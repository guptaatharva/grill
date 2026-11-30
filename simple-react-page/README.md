# Simple React Page

A small React page built with Vite: a heading, two profile cards and a counter.
It is themed on Grill, my course project (an automated viva tool).

## Run it

```bash
npm install
npm run dev      # open the URL Vite prints, usually http://localhost:5173/
```

## What is where

| File | What it does |
|---|---|
| `src/components/Header.jsx` | Takes a `title` prop and shows it in an `<h1>` |
| `src/components/ProfileCard.jsx` | Takes `name`, `role` and `skills` (an array); lists the skills with `.map()`, using each skill as its `key` |
| `src/components/Counter.jsx` | `const [count, setCount] = useState(0)` with Increase, Reset and (bonus) Decrease. Reset and Decrease are disabled when the count is 0, so it never goes below zero |
| `src/App.jsx` | Renders all three; `ProfileCard` is used twice with different props |
| `src/App.css` | The card layout (a grid that puts cards side by side when there is room) |

## Screenshots

| On load (count 0, Reset and Decrease disabled) | After pressing Increase three times |
|---|---|
| ![On load](docs/screenshots/01-initial.png) | ![After Increase](docs/screenshots/02-after-increase.png) |

## Reflection

A **prop** is a value a parent component passes to a child, like an argument to a function; the child reads it but does not change it, so the same `ProfileCard` can show two different people.
The **key** in a list lets React tell the items apart between renders, so when the list changes it updates, adds or removes only the right `<li>` instead of rebuilding or mixing up the items.
When **`setCount`** is called, React stores the new value and renders `Counter` again; the new JSX is compared with the old one and only the changed parts of the page (the number and the disabled state of the buttons) are updated in the DOM.
