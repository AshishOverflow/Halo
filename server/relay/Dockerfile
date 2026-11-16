# Multi-stage Dockerfile for Halo Go Signaling Relay
FROM golang:1.24-alpine AS builder

WORKDIR /src

# Cache dependencies
COPY go.mod go.sum ./
RUN go mod download

# Copy source and build static binary
COPY . .
RUN CGO_ENABLED=0 GOOS=linux go build -trimpath -ldflags="-s -w" -o /bin/halo-relay ./cmd/main.go

# Production runtime stage
FROM alpine:3.21

RUN apk --no-cache add ca-certificates tzdata \
    && addgroup -S halo && adduser -S halo -G halo

USER halo
WORKDIR /home/halo

COPY --from=builder /bin/halo-relay /usr/local/bin/halo-relay

ENV PORT=8080
EXPOSE 8080

HEALTHCHECK --interval=30s --timeout=5s --start-period=5s --retries=3 \
    CMD wget -qO- http://localhost:${PORT}/healthz || exit 1

ENTRYPOINT ["/usr/local/bin/halo-relay"]
