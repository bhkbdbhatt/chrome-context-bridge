# Razorpay fee model (INR)

Status: decision input. The product price stays **₹1** until this model is reviewed.
Source: <https://razorpay.com/pricing/> (India rate card, last updated December 2026).

## Standard domestic rate

Razorpay's standard domestic platform fee is **2% per successful transaction**.
GST at **18%** applies to the fee, not to the transaction amount. There is no
setup fee, AMC, or refund processing fee on the standard plan.

```text
razorpay fee = gross × 2%
GST on fee  = razorpay fee × 18%
net         = gross - razorpay fee - GST
effective   = net / gross
```

Fees are deducted at source and settlement is normally T+2. Instant settlement
is an optional paid add-on and is not assumed here.

## Per-price model

Assumes one successful domestic payment, no instant settlement, no chargeback,
and no international card.

| Gross | Razorpay 2% | GST 18% on fee | Net to seller | Effective |
|---:|---:|---:|---:|---:|
| ₹1 | ₹0.0200 | ₹0.0036 | **₹0.9764** | 97.64% |
| ₹49 | ₹0.9800 | ₹0.1764 | **₹47.8436** | 97.64% |
| ₹99 | ₹1.9800 | ₹0.3564 | **₹96.6636** | 97.64% |
| ₹199 | ₹3.9800 | ₹0.7164 | **₹194.3036** | 97.64% |
| ₹499 | ₹9.9800 | ₹1.7964 | **₹487.2236** | 97.64% |

The percentage is constant. What changes is whether the absolute net can absorb
the fixed cost of supporting a buyer.

## Fixed and hidden costs

| Cost | Assumption | Why it matters at ₹1 |
|---|---|---|
| Cloudflare Worker | Free tier is sufficient for launch | ₹0 at low volume |
| Cloudflare KV | Free tier is sufficient for launch | ₹0 at low volume |
| Custom domain | Optional; `*.workers.dev` is free | ₹0 or ~₹1,000/year |
| Chargeback / dispute | Not in the public rate card; assume a fixed operational cost per case | One dispute can exceed the net from hundreds of ₹1 sales |
| Refund | No Razorpay refund fee on the standard plan | Refunded sales still consume support time |
| Support | Even 5 minutes of human time costs far more than ₹0.98 | The real loss driver |
| Payment failure / retry | Failed attempts are not charged, but they cost trust and time | Micro-payments have a poor effort-to-value ratio |
| Tax and accounting | Every sale needs a record and reconciliation | Fixed effort per transaction |

Cloudflare's free tiers are not a substitute for a business cost model. If the
Worker or KV usage grows, or a custom domain is added, those costs are fixed per
month and must be recovered across sales.

## Break-even intuition

At ₹1, one support interaction costs more than the net from many sales. A single
chargeback, manual key replacement, or "I paid but did not get a key" email can
wipe out dozens of transactions.

At ₹49 or ₹99, the same support interaction is still annoying, but the product
has a realistic chance of covering it. The fee percentage does not improve much
with price; the **absolute contribution per buyer** does.

## Recommendation

1. **Do not launch a live Razorpay Payment Link at ₹1 without a deliberate
   decision.** Use Razorpay test mode to prove the flow first.
2. If the goal is a symbolic price, keep ₹1 only as a limited launch promotion
   and cap the support burden. Record the promotion end date.
3. For a sustainable one-time unlock, test **₹99** first. It is still an impulse
   purchase in India, gives ~₹96.66 net, and keeps the fee model simple.
4. Consider **₹199** if the ML features materially increase support or model
   costs. The extension does not pay for cloud inference when the user supplies
   their own key, but on-device and cloud setup still create support load.
5. Never absorb gateway fees silently in the copy. Say "one-time ₹99" and let
   Razorpay show the final amount.

## Decision record

| Date | Decision | Owner |
|---|---|---|
| 2026-12-10 | Price remains ₹1 until the Razorpay test-mode flow is proven; live pricing recommendation is ₹99 | Product |

Changing the price requires updating `config.js`, the website, the README, and
`scripts/check.ps1` in the same change. The current constraint check intentionally
keeps ₹1 so the price cannot drift by accident.
