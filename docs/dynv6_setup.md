# dynv6 setup

Use this if you want live video from the vacuum's camera and don't own a short domain. dynv6 gives you a very short name for free, and the server gets and renews a certificate for it by itself. On Windows, choose **dynv6** in the VacMITM installer, which does the steps below for you.

The vacuum's camera cuts the server's address off after 15 characters, see [Camera](camera.md). With a name such as `api-r.k7wq.v6.army` on port 443, it looks for `r.k7wq.v6.army/`, which is exactly 15.

Like with a name of your own, your router or local DNS has to point both names to the server's LAN IP: `api-r.k7wq.v6.army` and `r.k7wq.v6.army`. See [Installation](installation.md#network-setup).

## Get the name and the token

1. Make a free account at [dynv6.com](https://dynv6.com).
2. Add a zone with at most 4 letters or digits, ending in `.v6.army` or `.v6.navy`. The other endings are longer, so they leave less room.
3. Copy an HTTP token from [Keys](https://dynv6.com/keys). Treat it like a password.

## Tell the server

Put the token in `secrets/dynv6_token`, and this in `config.toml`:

```toml
[network]
stack_fqdn = "api-r.k7wq.v6.army"
https_port = 443

[tls]
mode = "dynv6_acme"
email = "you@example.com"
dynv6_token_file = "/run/secrets/dynv6_token"
acme_server = "zerossl"

[turn]
mode = "provided"
host = "192.168.1.20" # the server's LAN IP
port = 3478
username = "vacmitm"
password = "a-long-random-secret"
realm = "api-r.k7wq.v6.army"
```

And this in a file called `.env`, next to `compose.yaml`:

```sh
COMPOSE_PATH_SEPARATOR=;
COMPOSE_FILE=compose.yaml;compose.turn.yaml
ROBOROCK_SERVER_HTTPS_PORT=443
```

To get the certificate before the server starts, and to read what's wrong if there's a problem, run:

```bash
docker compose run --rm roborock-local-server roborock-local-server certificate --config /app/config.toml
```

## Good to know

- The certificate covers both names. `acme_server = "letsencrypt"` works too and needs no `email`. Choose the one your model accepts, see [Tested Vacuums](tested_vacuums.md). `acme_server = "actalis"` gives a certificate for one name only, so live video doesn't work with it.
- The server renews the certificate when it has 30 days left. If you make a new token at dynv6, replace the one in `secrets/dynv6_token`.
- This was tested with a stand-in for dynv6 and a test certificate authority, not with a real dynv6 account or a real vacuum's camera yet.
