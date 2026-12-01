# Medora design system

Medora uses a compact medical atlas identity. The mark combines two open pages with a diamond above the spine. Configure the product name, tagline, accent metadata and icon in `app/brand.ts`. The raster marks live in `public/brand`. The identity on the dashboard and sign-in page uses Henry Vandyke Carter’s anatomical plate 505 from the public-domain edition of Gray’s Anatomy. [Original illustration and licence](https://commons.wikimedia.org/wiki/File:Gray505.png)

## Colour and type

| Role | Light | Dark |
| --- | --- | --- |
| Canvas | #F7F8FA | #14201D |
| Surface | #FFFFFF | #1B2925 |
| Text | #14231E | #EEF5EF |
| Secondary text | #526574 | #B1C2BC |
| Primary action | #17644F | #99DBB8 |
| Selection | #E7F3ED | #274838 |
| Border | #E2E8F0 | #384943 |

Local Geist Sans supplies tabular numerals and scientific reading text. The design uses a darker secondary text value than the proposed #64748B for small labels. Variables in `app/study.css` also define success, warning and error colours. Status labels always carry text. Icons with independent actions have accessible names.

## Layout and interaction

The desktop shell has a collapsible left rail and a constrained reading area. At 900 CSS pixels and below, the rail becomes a menu and five destinations move to the bottom edge. At 650 pixels and below, study actions become rows, filters open above the bottom navigation and the exam palette becomes expandable. The mobile player pins previous and next actions above the safe area. Native inputs use the device keyboard and calendar.

Use purpose-specific cards, a 4–8 pixel base spacing rhythm, 7–15 pixel corner radii, subtle borders and visible keyboard focus. Dark mode persists per browser. Native dialogs handle keyboard focus, Escape and enlarged source images. Keep the complete high-resolution crop available to the zoom viewer. Source and answer review screens use simpler reading surfaces than the dashboard.
