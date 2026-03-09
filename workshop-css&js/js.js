/* ================================================================
   JS.js

   1. Hamburger menu  — smooth slide animation, all pages
   2. Shop page logic — original functionality, unchanged
   ================================================================ */

document.addEventListener("DOMContentLoaded", () => {
  // ─── 1. HAMBURGER MENU ───────────────────────────────────────
  //
  //  How the smooth open works:
  //  The nav list starts with  max-height: 0  (CSS default).
  //  Adding  .nav--open  transitions it to  max-height: 400px.
  //  This is the standard trick — height: auto can't animate,
  //  but max-height can.

  const hamburger = document.querySelector(".nav__hamburger");
  const navList = document.querySelector(".nav__list");

  if (hamburger && navList) {
    // Toggle open / closed on button click
    hamburger.addEventListener("click", (e) => {
      e.stopPropagation();
      const isOpen = navList.classList.toggle("nav--open");
      hamburger.classList.toggle("open", isOpen);
      document.body.classList.toggle("menu-open", isOpen);
    });

    // Close when any nav link is clicked
    navList.querySelectorAll("a").forEach((link) => {
      link.addEventListener("click", closeMenu);
    });

    // Close when clicking outside the nav
    document.addEventListener("click", (e) => {
      if (!hamburger.contains(e.target) && !navList.contains(e.target)) {
        closeMenu();
      }
    });

    // Close on Escape key
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape") closeMenu();
    });

    // Close when resizing back to desktop
    window.addEventListener("resize", () => {
      if (window.innerWidth > 768) closeMenu();
    });

    function closeMenu() {
      navList.classList.remove("nav--open");
      hamburger.classList.remove("open");
      document.body.classList.remove("menu-open");
    }
  }

  // ─── 2. SHOP PAGE LOGIC ──────────────────────────────────────
  // Only runs when the shop selects are present in the DOM.

  const selectCarO = document.getElementById("selectCar");
  if (!selectCarO) return; // not the shop page — stop here

  const selectCarT = document.getElementById("selectCar2");
  const selectCarTh = document.getElementById("selectCar3");
  const selectCarFo = document.getElementById("selectCar4");
  const selectCarFi = document.getElementById("selectCar5");

  // All product data in one place
  const products = {
    car1: { label: "BMW XM", price: 159995 },
    car2: { label: "BMW XM LABEL RED", price: 185995 },
    car3: { label: "The BMW M8", price: 150975 },
    car4: { label: "BMW M8 Gran Coupé", price: 140795 },
    car5: { label: "BMW M850i xDrive Gran Coupé", price: 106300 },
    car6: { label: "THE iX3 MODEL IMPRESSIV", price: 70000 },
    car7: { label: "THE iX3 MODEL INSPIRING", price: 114900 },
    car8: { label: "BMW i7 M70 xDRIVE", price: 169495 },
    car9: { label: "BMW M760e xDRIVE SEDAN", price: 214000 },
    car10: { label: "BMW X6 M Competition", price: 128195 },
    car11: { label: "X6 M60i xDrive", price: 94300 },
  };

  // Map each card's select to its label + price elements
  const cards = [
    { select: selectCarO, descId: "description", priceId: "price" },
    { select: selectCarT, descId: "descriptionTo", priceId: "priceTo" },
    { select: selectCarTh, descId: "descriptionTh", priceId: "priceTh" },
    { select: selectCarFo, descId: "descriptionFo", priceId: "priceFo" },
    { select: selectCarFi, descId: "descriptionFi", priceId: "priceFi" },
  ];

  cards.forEach(({ select, descId, priceId }) => {
    select.addEventListener("change", () => {
      const product = products[select.value];
      document.getElementById(descId).textContent = product.label;
      document.getElementById(priceId).textContent =
        `Price: $${product.price.toLocaleString()}`;
    });
  });

  // Basket
  const basket = [];

  function addToBasket(selectId) {
    const value = document.getElementById(selectId).value;
    basket.push(products[value].price);
    updateBasketDisplay();
  }

  function updateBasketDisplay() {
    const total = basket.reduce((sum, p) => sum + p, 0);
    document.getElementById("basket").innerHTML =
      `<p>Items: x${basket.length}</p>`;
    document.getElementById("totalCost").textContent =
      `Total: $${total.toLocaleString()}`;
  }

  function emptyCart() {
    basket.length = 0;
    updateBasketDisplay();
  }

  function checkout() {
    let total = basket.reduce((sum, p) => sum + p, 0);
    if (total >= 1000) total *= 1.1;
    if (confirm(`Total cost is $${total.toLocaleString()}. Do you accept?`)) {
      alert("Application Withdraw!");
      emptyCart();
    }
  }

  // Expose to HTML inline onclick handlers
  window.addToBasket = addToBasket;
  window.emptyCart = emptyCart;
  window.checkout = checkout;
});
