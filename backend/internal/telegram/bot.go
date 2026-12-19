// Package telegram is a Telegram front-end for ZecCheckout. It is a client of the same services as the
// web API: a chat is linked to a merchant with a one-time code created in the dashboard.
package telegram

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"log/slog"
	"mime/multipart"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"sync"
	"time"

	qrcode "github.com/skip2/go-qrcode"

	"github.com/zecpay/zecpay/backend/internal/apperr"
	"github.com/zecpay/zecpay/backend/internal/integrations"
	"github.com/zecpay/zecpay/backend/internal/invoice"
	"github.com/zecpay/zecpay/backend/internal/payment"
)

// Links stores chat <-> merchant bindings.
type Links interface {
	LinkChat(ctx context.Context, chatID int64, merchantID, userID string) error
	UnlinkChat(ctx context.Context, chatID int64) error
	LinkByChat(ctx context.Context, chatID int64) (Link, error)
	ChatsForMerchant(ctx context.Context, merchantID string) ([]int64, error)
	ConsumeLinkCode(ctx context.Context, hash string) (merchantID, userID string, err error)
	MerchantNameByID(ctx context.Context, id string) (string, error)
}

type Link struct {
	ChatID             int64
	MerchantID, UserID string
}

type Bot struct {
	Token     string
	BaseURL   string // default https://api.telegram.org
	PublicURL string // base of checkout links
	Links     Links
	Invoices  *invoice.Service
	HTTP      *http.Client

	once     sync.Once
	username string
}

type update struct {
	UpdateID int64 `json:"update_id"`
	Message  *struct {
		MessageID int64  `json:"message_id"`
		Text      string `json:"text"`
		Chat      struct {
			ID int64 `json:"id"`
		} `json:"chat"`
	} `json:"message"`
}

func (b *Bot) endpoint(method string) string {
	base := b.BaseURL
	if base == "" {
		base = "https://api.telegram.org"
	}
	return fmt.Sprintf("%s/bot%s/%s", base, b.Token, method)
}

func (b *Bot) client() *http.Client {
	if b.HTTP != nil {
		return b.HTTP
	}
	return &http.Client{Timeout: 70 * time.Second}
}

func (b *Bot) call(ctx context.Context, method string, params url.Values, out any) error {
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, b.endpoint(method), strings.NewReader(params.Encode()))
	if err != nil {
		return err
	}
	req.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	res, err := b.client().Do(req)
	if err != nil {
		return redact(err, b.Token)
	}
	defer res.Body.Close()
	body, _ := io.ReadAll(io.LimitReader(res.Body, 4<<20))
	var env struct {
		OK     bool            `json:"ok"`
		Result json.RawMessage `json:"result"`
		Desc   string          `json:"description"`
	}
	if err := json.Unmarshal(body, &env); err != nil {
		return err
	}
	if !env.OK {
		return fmt.Errorf("telegram %s: %s", method, env.Desc)
	}
	if out != nil {
		return json.Unmarshal(env.Result, out)
	}
	return nil
}

// redact keeps the bot token (part of every Telegram URL) out of logs.
func redact(err error, token string) error {
	return fmt.Errorf("%s", strings.ReplaceAll(err.Error(), token, "***"))
}

// Username returns the bot's @name (cached), used for deep links shown in the dashboard.
func (b *Bot) Username(ctx context.Context) string {
	b.once.Do(func() {
		var me struct {
			Username string `json:"username"`
		}
		if err := b.call(ctx, "getMe", url.Values{}, &me); err == nil {
			b.username = me.Username
		}
	})
	return b.username
}

func (b *Bot) send(ctx context.Context, chat int64, text string) {
	err := b.call(ctx, "sendMessage", url.Values{"chat_id": {strconv.FormatInt(chat, 10)}, "text": {text}, "disable_web_page_preview": {"true"}}, nil)
	if err != nil {
		slog.Warn("telegram send", "err", err)
	}
}

func (b *Bot) sendPhoto(ctx context.Context, chat int64, png []byte, caption string) {
	var buf bytes.Buffer
	w := multipart.NewWriter(&buf)
	_ = w.WriteField("chat_id", strconv.FormatInt(chat, 10))
	_ = w.WriteField("caption", caption)
	part, _ := w.CreateFormFile("photo", "invoice.png")
	_, _ = part.Write(png)
	_ = w.Close()
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, b.endpoint("sendPhoto"), &buf)
	if err != nil {
		return
	}
	req.Header.Set("Content-Type", w.FormDataContentType())
	res, err := b.client().Do(req)
	if err != nil {
		slog.Warn("telegram sendPhoto", "err", redact(err, b.Token))
		return
	}
	res.Body.Close()
}

// Run long-polls Telegram until ctx is cancelled.
func (b *Bot) Run(ctx context.Context) {
	var offset int64
	slog.Info("telegram bot started")
	for ctx.Err() == nil {
		var ups []update
		err := b.call(ctx, "getUpdates", url.Values{"offset": {strconv.FormatInt(offset, 10)}, "timeout": {"50"}}, &ups)
		if err != nil {
			if ctx.Err() == nil {
				slog.Warn("telegram getUpdates", "err", err)
			}
			select {
			case <-ctx.Done():
			case <-time.After(3 * time.Second):
			}
			continue
		}
		for _, u := range ups {
			offset = u.UpdateID + 1
			b.handle(ctx, u)
		}
	}
}

const help = `ZecCheckout — приём приватных платежей в Zcash.

Чтобы подключить чат: в дашборде откройте Settings → Integrations → Telegram, получите код и отправьте сюда /start КОД.

/invoice <сумма> [описание] — выставить счёт (в валюте магазина) с QR-кодом
/list — последние счета
/unlink — отключить этот чат

Бот ничего не может потратить: он видит только счета и статусы оплаты.`

func (b *Bot) handle(ctx context.Context, u update) {
	if u.Message == nil || u.Message.Text == "" {
		return
	}
	chat, text := u.Message.Chat.ID, strings.TrimSpace(u.Message.Text)
	cmd, args, _ := strings.Cut(text, " ")
	cmd, _, _ = strings.Cut(cmd, "@")
	args = strings.TrimSpace(args)
	switch cmd {
	case "/start":
		if args == "" {
			b.send(ctx, chat, help)
			return
		}
		b.link(ctx, chat, u.Message.MessageID, args)
	case "/invoice":
		b.invoice(ctx, chat, u.UpdateID, args)
	case "/list":
		b.list(ctx, chat)
	case "/unlink":
		if err := b.Links.UnlinkChat(ctx, chat); err != nil {
			b.send(ctx, chat, "Не удалось отключить чат.")
			return
		}
		b.send(ctx, chat, "Чат отключён.")
	default:
		b.send(ctx, chat, help)
	}
}

func (b *Bot) link(ctx context.Context, chat, msgID int64, code string) {
	// The code is single-use and short-lived, but remove it from the chat anyway.
	_ = b.call(ctx, "deleteMessage", url.Values{"chat_id": {strconv.FormatInt(chat, 10)}, "message_id": {strconv.FormatInt(msgID, 10)}}, nil)
	mid, uid, err := b.Links.ConsumeLinkCode(ctx, integrations.HashLinkCode(code))
	if err != nil {
		b.send(ctx, chat, "Код недействителен или истёк. Создайте новый в дашборде.")
		return
	}
	if err := b.Links.LinkChat(ctx, chat, mid, uid); err != nil {
		b.send(ctx, chat, "Не удалось подключить чат.")
		return
	}
	name, _ := b.Links.MerchantNameByID(ctx, mid)
	b.send(ctx, chat, fmt.Sprintf("Готово ✅ Чат подключён к «%s».\nПопробуйте: /invoice 1500 капучино", name))
}

func (b *Bot) merchantOf(ctx context.Context, chat int64) (string, bool) {
	l, err := b.Links.LinkByChat(ctx, chat)
	if err != nil {
		b.send(ctx, chat, "Чат не подключён. Откройте Settings → Integrations в дашборде и отправьте сюда /start КОД.")
		return "", false
	}
	return l.MerchantID, true
}

func (b *Bot) checkoutURL(token string) string {
	return strings.TrimRight(b.PublicURL, "/") + "/checkout/" + token
}

func (b *Bot) invoice(ctx context.Context, chat, updateID int64, args string) {
	mid, ok := b.merchantOf(ctx, chat)
	if !ok {
		return
	}
	amount, note, _ := strings.Cut(args, " ")
	note = strings.TrimSpace(note)
	if amount == "" {
		b.send(ctx, chat, "Использование: /invoice <сумма> [описание]\nнапример: /invoice 1500 капучино")
		return
	}
	name := note
	if name == "" {
		name = "Оплата"
	}
	// The update id makes a re-delivered Telegram update idempotent.
	inv, err := b.Invoices.Create(ctx, mid, invoice.CreateInput{
		Items: []invoice.ItemInput{{Name: name, UnitPrice: strings.ReplaceAll(amount, ",", "."), Quantity: 1}}, Note: note,
	}, fmt.Sprintf("tg:%d:%d", chat, updateID))
	if err != nil {
		msg := "Не удалось создать счёт."
		if apperr.KindOf(err) == apperr.Invalid || apperr.KindOf(err) == apperr.Conflict || apperr.KindOf(err) == apperr.Unavailable {
			msg += " " + err.Error()
		}
		b.send(ctx, chat, msg)
		return
	}
	zec := fmt.Sprintf("%.8f", float64(inv.AmountZatoshi)/1e8)
	caption := fmt.Sprintf("Счёт на %s %s ≈ %s ZEC\nДействителен до %s UTC\n%s", inv.TotalFiat.StringFixed(2), inv.Currency, trimZeros(zec), inv.ExpiresAt.UTC().Format("15:04"), b.checkoutURL(inv.PublicToken))
	if png, err := qrcode.Encode(inv.PaymentURI, qrcode.Medium, 512); err == nil {
		b.sendPhoto(ctx, chat, png, caption)
	} else {
		b.send(ctx, chat, caption)
	}
}

func trimZeros(s string) string { return strings.TrimRight(strings.TrimRight(s, "0"), ".") }

func (b *Bot) list(ctx context.Context, chat int64) {
	mid, ok := b.merchantOf(ctx, chat)
	if !ok {
		return
	}
	items, _, err := b.Invoices.List(ctx, mid, invoice.Filter{Limit: 10})
	if err != nil {
		b.send(ctx, chat, "Не удалось получить счета.")
		return
	}
	if len(items) == 0 {
		b.send(ctx, chat, "Счетов пока нет.")
		return
	}
	var sb strings.Builder
	for _, i := range items {
		fmt.Fprintf(&sb, "%s %s %s — %s\n", icon(i.Status), i.TotalFiat.StringFixed(2), i.Currency, i.Status)
	}
	b.send(ctx, chat, sb.String())
}

func icon(s string) string {
	switch s {
	case "paid":
		return "✅"
	case "overpaid":
		return "✅"
	case "underpaid", "review_required":
		return "⚠️"
	case "detected", "confirming":
		return "⏳"
	case "expired", "cancelled":
		return "⌛"
	}
	return "🕓"
}

// InvoiceChanged implements payment.Notifier: tells every linked chat about important status changes.
func (b *Bot) InvoiceChanged(ctx context.Context, o payment.Outcome) {
	if !o.Changed() {
		return
	}
	var msg string
	switch o.NewStatus {
	case "detected":
		msg = "⏳ Платёж обнаружен, ждём подтверждения."
	case "paid":
		msg = "✅ Счёт оплачен."
	case "overpaid":
		msg = "✅ Счёт оплачен (с переплатой)."
	case "underpaid":
		msg = "⚠️ Получена неполная сумма — счёт недоплачен."
	case "review_required":
		msg = "⚠️ Платёж требует проверки (например, откат блока)."
	default:
		return
	}
	inv, err := b.Invoices.Get(ctx, o.MerchantID, o.InvoiceID)
	if err != nil {
		return
	}
	msg += fmt.Sprintf("\n%s %s · получено %s ZEC\n%s", inv.TotalFiat.StringFixed(2), inv.Currency, trimZeros(fmt.Sprintf("%.8f", float64(inv.ReceivedZatoshi)/1e8)), b.checkoutURL(inv.PublicToken))
	chats, err := b.Links.ChatsForMerchant(ctx, o.MerchantID)
	if err != nil {
		return
	}
	for _, c := range chats {
		b.send(ctx, c, msg)
	}
}
