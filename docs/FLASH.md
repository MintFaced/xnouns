# Flash audit

Measured on 2026-12-09 from the running page at 1440 wide (`npm run flash:audit` for the CSS
animations, measured sizes for the two driven by script). For each animation the change times come
from its real keyframes; all of them step (`steps(1)`), so a value changes only at a keyframe, and the
"busiest second" is the most changes in any one-second window over two cycles. Brightness changes
(opacity, filter, colours, shadows, clip-path) are counted apart from movement (transform), which
shifts an element without changing its brightness.

The rule (directive section 0.4): no element changes brightness more than 3 times in any one second,
unless it is tiny. In WCAG terms a flash is a pair of opposing changes, so 3 changes or fewer in a
second is at most 1.5 flashes; the footer burst below is the one place that reaches 3 flashes.

## Every animated element

| Element | Size (px) | Cycle | Brightness changes, busiest second | Movement, busiest second | Verdict |
|---|---|---|---|---|---|
| The wall (`#tiles`, `tear`: hue shift and jolt) | 1180×287 | 7s | 2 (filter on, then off, 0.49s apart) | 4 | Large, within 3 |
| Footer glasses (`gnx`, `gsx`, with `gbar`, `gbar2`) | 620–677×270 | 12s | 6, as one burst of six cuts 48ms apart (0.24s) | 6 | The deliberate maximum: six changes, three flashes, then 5.76s of rest before the next burst (bursts at 4.8s and 10.8s of each cycle) |
| Hero wordmark (`jit` jitter) | 699×201 | 3.4s | 0 | 4 | Movement only |
| Hero wordmark (`rgb` colour drift) | 699×201 | 1.8s | Smooth (eased, no steps) | 0 | Not a flash |
| Hero XNoun (`.noun`, `tear`) | 342×342 | 7s | 2 | 4 | Within 3 |
| Hero ghost layers (`gr`, `gb`) | 336×336 | 1.4s, 1.9s | 0 | 3, 2 | Movement only |
| Banner (`mq`, scroll) | 3469×47 | 40s | 0 | Smooth | Movement only |
| Logo and banner separators (`gn`, `gs`: noggles to summer glasses) | 66×32 each (15 on the page) | 9s | 3 (cuts at 8.19s, 8.60s, 9.00s) | 3 | Within 3. The fourth change the tool reports at the cycle wrap is between two fully clipped (empty) states, so nothing visible changes |
| Live chip `● LIVE` (`blink`, only while live) | 64×22 | 1.2s | 2 | 0 | Small, within 3 |
| Countdown digit swap (script: one digit shows ▓▒░ for 150ms about every 2s) | 22×32 (one digit) | ~2s | 2 | 0 | Tiny, within 3 |
| Rarity meter, top segment (`blink`) | 39×25 | 1.2s | 2 | 0 | Small, within 3 |
| Rarity meter charge-up (`charge`, once, when first seen) | 436×46 whole meter; each segment 39×25 | Once | 1 per segment; up to 10 segments light 70ms apart, left to right | 0 | Each segment changes once, never back |
| Newest holder and just-settled tiles (`fresh` ring, cyan and pink) | 24×24 | 1.6s | 2 | 0 | Tiny, within 3 |
| XNoun on auction (`pend` outline) | 24×24 | 1.6s | 2 | 0 | Tiny, within 3 |
| X-ray (inverts the page) | Whole page | On click | 1 per click | 0 | Only when the visitor presses X |

Nothing large changes brightness more than 3 times in any second, apart from the footer burst
described above.

## The XCOPY artworks

The works in XMOX (BOT_ROT and DAMAGER, 504×504 on desktop) are animated GIFs shown exactly as XCOPY
made them, including for visitors who ask for reduced motion (Ryan's decision, 2026-12-09: "they
should be as the artist intended"). The site does not control their frame rate, and glitch work can
flash faster than 3 times a second over a large area. They are lazy-loaded behind a still frame, so
they only play once scrolled to. This is a deliberate exemption from the rule above, not an oversight.

## Reduced motion

With `prefers-reduced-motion: reduce`, every CSS animation and transition is off
(`*{animation:none!important;transition:none!important}`), the countdown never swaps a digit, the
rarity meters show lit and still, the footer shows static noggles, and the XNoun's ghost layers stop.
The XCOPY artworks keep playing (above). `npm run check:motion` checks this: 0 animations running with
reduced motion, against 45 without.
