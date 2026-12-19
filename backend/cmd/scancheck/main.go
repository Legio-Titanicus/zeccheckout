// scancheck is a developer tool: it registers a UFVK with the scanner and prints events.
package main

import (
	"context"
	"fmt"
	"os"
	"strconv"
	"time"

	"github.com/zecpay/zecpay/backend/internal/zcash"
)

func main() {
	addr, ufvk := os.Args[1], os.Args[2]
	birthday, _ := strconv.Atoi(os.Args[3])
	c, err := zcash.Dial(addr)
	if err != nil {
		panic(err)
	}
	ctx, cancel := context.WithTimeout(context.Background(), 90*time.Second)
	defer cancel()
	if err := c.Health(ctx); err != nil {
		panic(err)
	}
	st, err := c.RegisterWallet(ctx, "smoke", ufvk, uint32(birthday))
	fmt.Println("register:", st, err)
	a1, d1, err := c.ReceivingAddress(ctx, "smoke", "inv-1")
	a1b, _, _ := c.ReceivingAddress(ctx, "smoke", "inv-1")
	a2, _, _ := c.ReceivingAddress(ctx, "smoke", "inv-2")
	fmt.Println("addr stable:", a1 == a1b, "distinct:", a1 != a2, "div:", d1, err)
	_ = c.Stream(ctx, 0, func(e *zcash.PaymentEvent) error {
		fmt.Println("event", e.Seq, e.Type, e.GetPayment().GetPaymentId(), e.GetPayment().GetZatoshi(), "conf", e.GetPayment().GetConfirmations(), "addr", e.GetPayment().GetAddress(), "wallet", e.GetWallet().GetSyncedHeight())
		return nil
	})
}
