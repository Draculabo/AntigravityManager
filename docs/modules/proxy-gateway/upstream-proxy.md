# Set up an upstream proxy

[简体中文](upstream-proxy.zh-CN.md)

The upstream proxy sends the application's outgoing Google/Gemini API requests through one HTTP(S)
proxy. It applies to every account in the application, so all accounts share the same exit IP.

> A proxy changes the exit IP only. It does not remove the
> [account risks](../../../README.md#data-and-account-risks) of using the local gateway.

## Choose a proxy

- Use an `http://` or `https://` proxy URL. SOCKS5 URLs are not accepted in this field.
- Prefer an exit IP that stays the same. Accounts that change country or city between requests are
  more likely to be asked to verify.
- Choose the country where the accounts are normally used.

## Example: ProxyLane (sponsor)

[ProxyLane](https://proxylane.dev/go/agm-gh) sponsors this project: static home ISP IPs in 20+
countries (dedicated to one customer, same IP all term, unlimited traffic), plus residential proxy
pools in 195 countries (98.7% of residential IPs rated low risk by Scamalytics, traffic never
expires, no KYC). Any other HTTP(S) proxy provider works the same way here.

| Type             | Exit IP                                           | Proxy URL                                                                             |
| ---------------- | ------------------------------------------------- | ------------------------------------------------------------------------------------- |
| Static ISP       | One dedicated home IP all term, unlimited traffic | `http://USERNAME:PASSWORD@IP:PORT`                                                    |
| Residential pool | One home IP per session, for up to 72 hours       | `http://USERNAME_c_US_city_New-York_s_ag1_ttl_72h:PASSWORD@us.gw.proxylane.dev:10000` |

Copy the values from the ProxyLane dashboard. In the residential URL, `c_US_city_New-York` sets the
location and `s_ag1` names the session: keep the same name to keep
the same IP while that home device stays online.

Code `AGMANAGER30` gives 30% off, one use per account.

## Example: FlewIP (sponsor)

[FlewIP](https://flewip.com/?utm_source=antigravitymanager&utm_medium=referral&utm_campaign=antigravitymanager)
offers proxy IPs in 190+ countries and regions. Residential proxies start at $0.18/GB and static
ISP proxies start at $5/IP/month, with automatic rotation and sticky sessions. Copy the HTTP(S)
proxy details from the FlewIP dashboard and use the same format here:

`http://USERNAME:PASSWORD@PROXY_HOST:PORT`

Code `FLEWIP` gives 10% off the first order.

## Save and enable

1. Open **Settings → Proxy → Gateway settings** and find **Upstream Proxy**.
2. Paste the address into **Proxy URL** and select **Save**.
3. Turn on **Enable Upstream Proxy**.
4. Refresh an account's quota. If it loads, requests are going through the proxy.

If the username or password contains `@`, `:`, `/` or `#`, percent-encode it first. For example, `@`
becomes `%40`.

## Troubleshooting

| Problem                                | What to do                                                                             |
| -------------------------------------- | -------------------------------------------------------------------------------------- |
| The URL is reported as invalid         | Check that it starts with `http://` or `https://` and that credentials are encoded     |
| The switch cannot be turned on         | Save a valid proxy URL first                                                           |
| Requests fail after enabling the proxy | Turn the proxy off and retry. If that works, check the proxy's credentials and balance |

Clearing the URL also turns the proxy off. Proxy URLs contain credentials, so do not paste them into
public issues.
