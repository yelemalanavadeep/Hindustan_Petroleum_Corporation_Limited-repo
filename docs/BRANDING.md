# Brand theme: sky blue + golden yellow
All colours live in the variables at the top of `src/styles.css`.
- **Sky blue `#009FE3`** is dominant: sidebar, primary buttons, login and admin backgrounds/headers, table accents, charts, browser `theme-color`.
- **Golden yellow `#FADC06`**: active nav item, key actions (`.btn.gold`), KPI top border, login card top, admin badge/sign-in button.
- **White** cards and inputs on a very light sky page (`#F2FAFE`).
- **Text** is near-black `#10212B` (muted `#41586A`). Dark text is used on sky-blue surfaces because white on `#009FE3` is only 2.97:1 (fails WCAG AA); dark on sky is 5.55:1.
- Red is kept only for errors / destructive buttons.
- No dark blue / navy anywhere. `tests/theme.test.mjs` fails if navy, green, purple or pink returns, if a CSS variable is undefined, or if a text/background pair drops below 4.5:1.
