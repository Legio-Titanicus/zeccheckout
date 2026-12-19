# syntax=docker/dockerfile:1
# Build context is the repository root because the gRPC contract lives in proto/.
FROM rust:1-bookworm AS build
WORKDIR /src
COPY scanner/Cargo.toml scanner/Cargo.lock scanner/build.rs ./scanner/
COPY proto ./proto
COPY scanner/src ./scanner/src
RUN cd scanner && cargo build --release --locked

FROM debian:bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates && rm -rf /var/lib/apt/lists/* \
 && useradd --uid 10001 --no-create-home --shell /usr/sbin/nologin scanner \
 && mkdir /data && chown 10001:10001 /data
COPY --from=build /src/scanner/target/release/zecpay-scanner /app/zecpay-scanner
USER 10001
ENV SCANNER_DATA_DIR=/data SCANNER_LISTEN=0.0.0.0:50051
EXPOSE 50051
HEALTHCHECK --interval=15s --timeout=5s --start-period=20s --retries=5 CMD ["/app/zecpay-scanner", "healthcheck"]
ENTRYPOINT ["/app/zecpay-scanner"]
