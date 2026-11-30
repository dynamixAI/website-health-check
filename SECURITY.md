# Security policy

## Reporting a problem

Please don't open a public issue for a security problem.

Email **security@dynamixai.co.uk** with:

- what you found
- steps to reproduce it
- what an attacker could do with it

You'll get a reply within 3 working days. Once it's fixed, you'll be credited in the release notes if you'd like.

## In scope

- the checker at check.dynamixai.co.uk
- the code in this repository

## Out of scope

- denial of service by sending lots of traffic
- reports from automated scanners with no working example
- missing headers that have no real effect

## Please don't

- use the checker to scan websites you don't own in bulk
- try to reach internal Cloudflare or cloud provider addresses beyond what's needed to show the problem

## How the tool protects itself

See [docs/security.md](docs/security.md).
