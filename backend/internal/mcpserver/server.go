package mcpserver

import (
	"bufio"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"log/slog"
	"sync"
)

const protocolVersion = "2025-06-18"

// Tool is one MCP tool. Handler returns a JSON-serialisable result or an error that is reported
// to the model as a tool error (isError), not as a protocol error.
type Tool struct {
	Name        string
	Description string
	Schema      map[string]any
	ReadOnly    bool
	Handler     func(ctx context.Context, args json.RawMessage) (any, error)
}

// Server speaks newline-delimited JSON-RPC 2.0 (MCP stdio transport).
type Server struct {
	Name, Version string
	Tools         []Tool
	Log           *slog.Logger // must NOT write to stdout
}

type rpcReq struct {
	JSONRPC string          `json:"jsonrpc"`
	ID      json.RawMessage `json:"id,omitempty"`
	Method  string          `json:"method"`
	Params  json.RawMessage `json:"params,omitempty"`
}

type rpcErr struct {
	Code    int    `json:"code"`
	Message string `json:"message"`
}

// Serve reads requests from r and writes responses to w until r is closed or ctx is done.
func (s *Server) Serve(ctx context.Context, r io.Reader, w io.Writer) error {
	var wmu sync.Mutex
	write := func(v any) {
		b, _ := json.Marshal(v)
		wmu.Lock()
		defer wmu.Unlock()
		_, _ = w.Write(append(b, '\n'))
	}
	sc := bufio.NewScanner(r)
	sc.Buffer(make([]byte, 1<<20), 8<<20)
	var wg sync.WaitGroup
	for sc.Scan() {
		line := sc.Bytes()
		if len(line) == 0 {
			continue
		}
		var req rpcReq
		if err := json.Unmarshal(line, &req); err != nil {
			write(map[string]any{"jsonrpc": "2.0", "id": nil, "error": rpcErr{-32700, "parse error"}})
			continue
		}
		isNote := len(req.ID) == 0
		reply := func(result any, e *rpcErr) {
			if isNote {
				return
			}
			m := map[string]any{"jsonrpc": "2.0", "id": req.ID}
			if e != nil {
				m["error"] = e
			} else {
				m["result"] = result
			}
			write(m)
		}
		switch req.Method {
		case "initialize":
			var p struct {
				ProtocolVersion string `json:"protocolVersion"`
			}
			_ = json.Unmarshal(req.Params, &p)
			v := protocolVersion
			if p.ProtocolVersion != "" {
				v = p.ProtocolVersion
			}
			reply(map[string]any{
				"protocolVersion": v,
				"capabilities":    map[string]any{"tools": map[string]any{}},
				"serverInfo":      map[string]any{"name": s.Name, "version": s.Version},
				"instructions":    "ZecCheckout: pay Zcash (testnet) invoices and manage them. Payments are limited by a local spending policy; always show the user the dry-run plan before confirming.",
			}, nil)
		case "ping":
			reply(map[string]any{}, nil)
		case "tools/list":
			list := make([]map[string]any, 0, len(s.Tools))
			for _, t := range s.Tools {
				list = append(list, map[string]any{
					"name": t.Name, "description": t.Description, "inputSchema": t.Schema,
					"annotations": map[string]any{"readOnlyHint": t.ReadOnly, "destructiveHint": !t.ReadOnly, "openWorldHint": true},
				})
			}
			reply(map[string]any{"tools": list}, nil)
		case "tools/call":
			// Tool calls may take minutes (waiting, proving); run them concurrently so ping still works.
			wg.Add(1)
			go func(req rpcReq, reply func(any, *rpcErr)) {
				defer wg.Done()
				reply(s.call(ctx, req.Params), nil)
			}(req, reply)
		default:
			if !isNote {
				reply(nil, &rpcErr{-32601, "method not found: " + req.Method})
			}
		}
	}
	wg.Wait()
	return sc.Err()
}

func (s *Server) call(ctx context.Context, params json.RawMessage) any {
	var p struct {
		Name      string          `json:"name"`
		Arguments json.RawMessage `json:"arguments"`
	}
	if err := json.Unmarshal(params, &p); err != nil {
		return toolErr("invalid call parameters")
	}
	for _, t := range s.Tools {
		if t.Name != p.Name {
			continue
		}
		if len(p.Arguments) == 0 {
			p.Arguments = json.RawMessage("{}")
		}
		out, err := t.Handler(ctx, p.Arguments)
		if err != nil {
			if s.Log != nil {
				s.Log.Warn("tool failed", "tool", t.Name, "err", err)
			}
			return toolErr(err.Error())
		}
		b, _ := json.MarshalIndent(out, "", "  ")
		return map[string]any{"content": []map[string]any{{"type": "text", "text": string(b)}}, "isError": false}
	}
	return toolErr(fmt.Sprintf("unknown tool %q", p.Name))
}

func toolErr(msg string) any {
	return map[string]any{"content": []map[string]any{{"type": "text", "text": msg}}, "isError": true}
}
