# 🚗 BMW Fan Website

A fully responsive, multi-page BMW fan website built with pure **HTML**, **CSS**, and **JavaScript** — no frameworks, no dependencies.

---

## 📸 Pages

| Page | File | Description |
|------|------|-------------|
| Home | `home.html` | Hero section, video, CTA |
| Models | `items.html` | BMW model showcases with specs |
| Shop | `shop.html` | Car cards, basket & checkout form |
| Contact | `contact.html` | Contact form |

---

## 📁 Project Structure

```
bmw-website/
│
├── home.html
├── items.html
├── shop.html
├── contact.html
│
├── workshop-css&js/
│   ├── style.css       # All styles — shared + per-page
│   └── js.js           # Hamburger menu + shop logic
│
└── images/
    ├── logo-light.svg
    ├── Logo_BMW.svg
    ├── cannes24-00-teaser-hd1.webp
    ├── exl-01-stage-hd98080.mp4
    └── ...
```

---

## ✨ Features

- **Fully responsive** — works on desktop, tablet, and mobile
- **Smooth hamburger menu** — slides open/closed with CSS `max-height` transition
- **Per-page navigation** — each page has its own nav colour scheme
- **Shop with basket** — add cars to basket, calculate total, checkout with tax
- **Dynamic car cards** — dropdown selects update price and description in real time
- **Scroll-lock** — page scroll disabled while mobile menu is open
- **CSS `clamp()`** — font sizes and spacing scale fluidly across all screen sizes

---

## 🧠 How the Hamburger Menu Works

The menu uses a **`max-height` CSS transition** — the only reliable way to animate a collapsing list:

```css
/* Collapsed — invisible, takes no space */
.nav__list {
    max-height: 0;
    overflow: hidden;
    transition: max-height 0.4s ease;
}

/* Open — JS adds this class */
.nav__list.nav--open {
    max-height: 400px;
}
```

JavaScript adds/removes `.nav--open` on the list and `.open` on the button (which morphs it into ×). The menu also closes automatically on: link click · outside click · Escape key · window resize above 768px.

---

## 📐 Responsive Breakpoints

| Breakpoint | Behaviour |
|------------|-----------|
| `> 768px` | Desktop nav visible, hamburger hidden |
| `≤ 1024px` | Nav gaps tighten, shop cards shrink slightly |
| `≤ 768px` | Hamburger appears, menu slides down, sections stack |
| `≤ 480px` | Single-column shop cards, spec labels hidden |
| `≤ 360px` | Footer compressed to 2 columns |

---

## 🗂️ CSS Architecture

`style.css` is organised into 10 clearly labelled sections:

```
1.  Reset & Base
2.  Navigation
3.  Hamburger Button
4.  Mobile Menu  ← smooth slide animation
5.  Home Page
6.  Contact Page
7.  Models Page
8.  Shop Page
9.  Footer
10. Breakpoints
```

---

## 🛠️ Setup

No build tools or installs needed. Just open any HTML file in a browser:

```bash
# Clone the repo
git clone https://github.com/your-username/bmw-website.git

# Open in browser
open home.html
```

Or use a local server for best results (avoids video autoplay restrictions):

```bash
# With VS Code — install Live Server extension, then click "Go Live"

# With Python
python -m http.server 8000
# then visit http://localhost:8000/home.html
```

---

## 🧩 Tech Stack

| Technology | Usage |
|------------|-------|
| HTML5 | Page structure and semantics |
| CSS3 | Layout, animations, responsive design |
| Vanilla JS | Hamburger menu, shop basket logic |

---

## 📄 License

This is a personal fan project for educational purposes. All BMW branding, logos, and imagery are property of **BMW AG**.
