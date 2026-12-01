# Medora accessibility report

The Phase 4 Playwright suite ran axe-core against Chromium at 1440 × 900 on the overview, and at 320 × 568 on the library, profile, practice setup and mock generator. It also scanned the mobile profile in dark mode. The scans used the WCAG 2.0 A, 2.0 AA and 2.1 AA tags.

| Screen or state | Automated violations |
| --- | ---: |
| Desktop overview | 0 |
| Mobile question bank | 0 |
| Mobile profile | 0 |
| Mobile practice setup | 0 |
| Mobile mock generator | 0 |
| Mobile profile in dark mode | 0 |

The Chromium suite checked dashboard layout widths at 320, 390, 412, 768, 1024 and 1440 CSS pixels. It also exercised the five-destination mobile navigation, labelled radio buttons, image viewer dismissal using Escape and theme persistence. The WebKit suite tested keyboard focus from email to password and mobile navigation. These runs used browser emulation on macOS.

Buttons and links use visible focus styles. Colour and text both identify exam palette states. The original source uses meaningful page and option labels. Scientific content available only in a source crop still needs a reviewed, answer-neutral textual description. KaTeX supplies MathML when an explicit LaTeX string exists. The imported bank currently represents verified pilot equations as images.

Physical-device screen-reader checks, touch and orientation trials, and full WCAG conformance review remain open. The scans cover the states above and provide automated findings for those states.

Raw results are in [desktop axe output](phase4/axe-dashboard.json) and [mobile axe output](phase4/axe-mobile.json).
