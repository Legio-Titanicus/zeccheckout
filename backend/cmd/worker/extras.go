package main

import (
	"context"
	"log/slog"

	"github.com/zecpay/zecpay/backend/internal/app"
	"github.com/zecpay/zecpay/backend/internal/payment"
	"github.com/zecpay/zecpay/backend/internal/worker"
)

// setupExtras attaches the notifiers (webhooks, Telegram bot) to the processor and returns periodic jobs.
func setupExtras(ctx context.Context, a *app.App, proc *payment.Processor) []worker.Hook {
	hooks := a.Integrations()
	proc.Notify = append(proc.Notify, hooks)
	if bot := a.TelegramBot(); bot != nil {
		proc.Notify = append(proc.Notify, bot)
		go bot.Run(ctx)
	} else {
		slog.Info("telegram bot disabled (no TELEGRAM_BOT_TOKEN)")
	}
	return []worker.Hook{hooks}
}
