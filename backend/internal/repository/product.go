package repository

import (
	"context"
	"strings"

	"github.com/jackc/pgx/v5"

	"github.com/zecpay/zecpay/backend/internal/product"
)

// Products implements product.Store.
type Products struct{ *Postgres }

const prodCols = `id::text, merchant_id::text, name, description, price::text, currency, image_url, is_active, created_at, updated_at`

func scanProduct(r pgx.Row) (product.Product, error) {
	var pr product.Product
	var price string
	err := r.Scan(&pr.ID, &pr.MerchantID, &pr.Name, &pr.Description, &price, &pr.Currency, &pr.ImageURL, &pr.IsActive, &pr.CreatedAt, &pr.UpdatedAt)
	pr.Price = dec(price)
	return pr, err
}

func (p Products) Create(ctx context.Context, pr product.Product) (product.Product, error) {
	return scanProduct(p.Pool.QueryRow(ctx,
		`INSERT INTO products (merchant_id, name, description, price, currency, image_url) VALUES ($1,$2,$3,$4::numeric,$5,$6) RETURNING `+prodCols,
		pr.MerchantID, pr.Name, pr.Description, pr.Price.StringFixed(2), pr.Currency, pr.ImageURL))
}

func (p Products) List(ctx context.Context, merchantID string, f product.Filter) ([]product.Product, int, error) {
	like := "%" + strings.NewReplacer(`\`, `\\`, `%`, `\%`, `_`, `\_`).Replace(f.Query) + "%"
	var total int
	if err := p.Pool.QueryRow(ctx, `SELECT count(*) FROM products WHERE merchant_id=$1 AND ($2::boolean IS NULL OR is_active=$2) AND ($3='' OR name ILIKE $4)`,
		merchantID, f.Active, f.Query, like).Scan(&total); err != nil {
		return nil, 0, err
	}
	rows, err := p.Pool.Query(ctx, `SELECT `+prodCols+` FROM products WHERE merchant_id=$1 AND ($2::boolean IS NULL OR is_active=$2) AND ($3='' OR name ILIKE $4)
		ORDER BY created_at DESC, id LIMIT $5 OFFSET $6`, merchantID, f.Active, f.Query, like, f.Limit, f.Offset)
	if err != nil {
		return nil, 0, err
	}
	defer rows.Close()
	var out []product.Product
	for rows.Next() {
		pr, err := scanProduct(rows)
		if err != nil {
			return nil, 0, err
		}
		out = append(out, pr)
	}
	return out, total, rows.Err()
}

func (p Products) Get(ctx context.Context, merchantID, id string) (product.Product, error) {
	pr, err := scanProduct(p.Pool.QueryRow(ctx, `SELECT `+prodCols+` FROM products WHERE id=$1 AND merchant_id=$2`, id, merchantID))
	return pr, notFound(err, "product")
}

func (p Products) Update(ctx context.Context, merchantID, id string, pt product.Patch) (product.Product, error) {
	pr, err := scanProduct(p.Pool.QueryRow(ctx,
		`UPDATE products SET name=COALESCE($3,name), description=COALESCE($4,description), price=COALESCE($5::numeric,price),
		   currency=COALESCE($6,currency), image_url=CASE WHEN $7::text IS NULL THEN image_url WHEN $7='' THEN NULL ELSE $7 END,
		   is_active=COALESCE($8,is_active), updated_at=now()
		 WHERE id=$1 AND merchant_id=$2 RETURNING `+prodCols,
		id, merchantID, pt.Name, pt.Description, pt.Price, pt.Currency, pt.ImageURL, pt.IsActive))
	return pr, notFound(err, "product")
}

func (p Products) ActiveByIDs(ctx context.Context, merchantID string, ids []string) ([]product.Product, error) {
	rows, err := p.Pool.Query(ctx, `SELECT `+prodCols+` FROM products WHERE merchant_id=$1 AND is_active AND id = ANY($2::uuid[])`, merchantID, ids)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []product.Product
	for rows.Next() {
		pr, err := scanProduct(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, pr)
	}
	return out, rows.Err()
}
