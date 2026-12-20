# syntax=docker/dockerfile:1
# One image holds the Go binaries (api, worker and the MCP server); the compose service picks the command.
FROM golang:1.27-bookworm AS build
WORKDIR /src
COPY go.mod go.sum ./
RUN go mod download
COPY backend ./backend
COPY zip321 ./zip321
COPY demopay ./demopay
RUN CGO_ENABLED=0 go build -trimpath -ldflags="-s -w" -o /out/api ./backend/cmd/api \
 && CGO_ENABLED=0 go build -trimpath -ldflags="-s -w" -o /out/worker ./backend/cmd/worker \
 && CGO_ENABLED=0 go build -trimpath -ldflags="-s -w" -o /out/mcp ./backend/cmd/mcp

FROM gcr.io/distroless/static-debian12:nonroot
COPY --from=build /out/api /app/api
COPY --from=build /out/worker /app/worker
COPY --from=build /out/mcp /app/mcp
USER nonroot
EXPOSE 8080
ENTRYPOINT []
CMD ["/app/api", "serve"]
