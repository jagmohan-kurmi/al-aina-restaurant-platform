# Design system

## Direction

Royal Mughlai dining with warm editorial storytelling. The public site should feel handcrafted and culinary, using dark charcoal, warm ivory, antique gold and restrained copper. Operations screens should be dense, high-contrast, predictable and touch-friendly for busy service.

The source brief proposes: charcoal #121416, deep black #0B0D0E, warm black #191816, royal gold #D4AF37, antique gold #C69B4B, burnt orange #D97732, copper #A65E36, warm ivory #FFF4DC, muted cream #D8C8AD, success green #27864A and error red #C43D35. Validate actual contrast in each usage; semantic color never carries meaning alone.

## Typography

Use one decorative serif only for selected display moments, an editorial serif for section headings, and a highly legible sans for interface/body text. Candidate families named by the brief are Cinzel Decorative, Cormorant Garamond, DM Sans or Manrope, and Mukta or Hind for Hindi. Confirm licensing, Hindi glyph coverage, load impact and final pairing before shipping; use system fallbacks. Do not use decorative faces for prices, controls or dense POS data.

## Photography and logo

Use the client's authentic food and restaurant photography with consistent warm direction and real serving contexts. Avoid repeat stock images and visibly artificial food. Original menu photographs and logo artwork were not supplied with the text attachment. Until provided, use neutral development placeholders in internal previews only; do not invent or publish a replacement mark as the client logo. Do not fabricate a restaurant address, dining room, chef or signature dish imagery.

## Public website layout

- Use a strong editorial hero with a copper handi/biryani visual only when an approved authentic or commissioned image exists. If unavailable, compose a restrained dark typographic hero with no false dish photography.
- Keep navigation compact, ordering access visible, category browsing scannable and prices legible.
- Use varied section compositions: editorial story, asymmetric dish feature, category rail, compact menu rows, event/gallery grid and location panel. Avoid repeating the same rounded card grid.
- Food images use a small, consistent aspect-ratio set and declared dimensions. Lazy-load below the fold.
- Motion is limited to image fades, subtle parallax and entrance transitions; do not delay interaction. Pause offscreen animation and honor prefers-reduced-motion.
- Mobile uses accessible menu navigation, thumb-sized controls, no horizontal overflow and persistent cart only when ordering is operational.

## Operations UI

- Optimize POS, order queue and KDS for glanceability: clear status text, time-in-state, keyboard/touch input, stable item positions and restrained color.
- Minimum touch targets and contrast must be validated at actual tablet/terminal sizes. Dense tables need sticky identity columns and explicit empty/loading/error states.
- High-risk financial actions require confirmation/approval, reason capture and visible audit state.
- Color labels always include text and accessible semantics.

## Component and content principles

Use consistent spacing, type scale, focus rings, error treatment, loading patterns, table density and responsive breakpoints. Keep components aligned to a domain action; buttons must have working behavior or be omitted/disabled with an explanation. Never use dummy reviews, ratings, bestseller labels, sold-out signals, statistics or offer countdowns. A bestseller requires real sales data and a documented calculation.
