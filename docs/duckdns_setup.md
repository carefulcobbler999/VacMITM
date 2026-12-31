# DuckDNS setup

Use this if you don't own a domain. DuckDNS gives you a name such as `api-rr.duckdns.org` for free, and the server gets and renews a certificate for it by itself. On Windows, choose **DuckDNS** in the VacMITM installer, which does the steps below for you.

A DuckDNS name works like one of your own: your router or local DNS still has to point it to the server's LAN IP. See [Installation](installation.md#network-setup).

## Get the name and the token

1. Sign in at [duckdns.org](https://www.duckdns.org).
2. Add a domain that starts with `api-` and has at most 19 characters. Longer names don't fit into a vacuum with the default port.
3. Copy the token from the top of that page. It works for every name in your account, so treat it like a password.

## Tell the server

Put the token in `secrets/duckdns_token`, and this in `config.toml`:

```toml
[network]
stack_fqdn = "api-rr.duckdns.org"

[tls]
mode = "duckdns_acme"
email = "you@example.com"
duckdns_token_file = "/run/secrets/duckdns_token"
acme_server = "zerossl"
```

`acme_server = "actalis"` works the same way as in [Cloudflare setup](cloudflare_setup.md), with the two codes from your Actalis account. `acme_server = "letsencrypt"` needs no `email` and isn't affected by [ZeroSSL's limit of 3 free certificates from 2027](https://zerossl.com/p/plans-2027). Check [Tested Vacuums](tested_vacuums.md) to see which one your model accepts.

To get the certificate before the server starts, and to read what's wrong if there's a problem, run:

```bash
docker compose run --rm roborock-local-server roborock-local-server certificate --config /app/config.toml
```

## Good to know

- The certificate only covers the server's own name. DuckDNS keeps one text record per name, so there are no wildcards and no second names. Cameras that look for the name without `api-` need another way, such as [dynv6](dynv6_setup.md). See [Camera](camera.md).
- The server renews the certificate when it has 30 days left. If you make a new token at DuckDNS, replace the one in `secrets/duckdns_token`.
- This was tested with a stand-in for DuckDNS and a test certificate authority, not with a real DuckDNS account yet.
