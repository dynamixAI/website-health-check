# 0001 Run on a Cloudflare Worker

## Status

Accepted, November 2026

## Context

The main DynamixAI site is static and already on Cloudflare. The checker needs a small server because browsers can't fetch other websites directly, and it has to be cheap to run.

## Options

- **Cloudflare Worker**: free tier, already on Cloudflare, built-in rate limiting and Turnstile, can't reach private networks
- **Home server (the Dell)**: free, but it would fetch strangers' addresses from a home network, which is a real risk
- **Python on a cloud server**: familiar, but costs money and needs patching

## Decision

Use a Cloudflare Worker with static assets, on its own subdomain.

## Consequences

- 10ms CPU limit per request, so parsing must stay simple and fast
- no access to private networks, which reduces SSRF risk
- the checker can be deployed and rolled back without touching the main site
