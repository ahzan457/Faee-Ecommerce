/* ============================================================
   FAEE — THE WARDROBE LOOKBOOK
   ------------------------------------------------------------
   · Left rail ................ our collections (vertical scroll)
   · Centre cabinet ........... the full edit of the selected
                                collection, listed vertically
                                (3-column wardrobe grid)
   · Right showcase ........... arched virtual mirror (75%): the
                                selected dress, plus a drag-driven
                                “View 360°” turntable; compact
                                product details (25%): name, price,
                                size selector, Add to Cart
   · Bottom switcher .......... 01 / 04 + arrows
   ============================================================ */

(function () {
  'use strict';

  /* ============================================================
     1 · DATA — curated FAEE looks
     Every look carries a real FAEE catalogue photograph. The
     wardrobe is extended with live store stock (see 1b) whenever
     the FAEE API is reachable; the curated edit always works.
     ============================================================ */
  const COLLECTIONS = [
      /* ---------------- CORDSETS ---------------- */
      {
        key: "cordsets",
        name: "Cordsets",
        crumb: "CORDSETS",
        subtitle: "Effortless style, unmatched comfort.",
        eyebrow: "CORDSETS",
        viewAll: "collections.html?cat=CORDSETS",
        thumb: "./Categories/cordset.jpg.jpeg",
        thumbFallback: "./Categories/cordset.jpg.jpeg",
        subs: [
          "Premium Short Cordset",
          "Premium Long Cordset"
        ],
        looks: [
          {
            id: "mauve-muse-cordset",
            title: "Mauve Muse Cordset",
            name: "Mauve Muse Cordset",
            sub: "Premium Short Cordset",
            price: 55,
            fabric: "Poly Linen",
            fit: "M – XXL",
            sizes: ["M","L","XL","XXL"],
            copy: "Soft and flowy poly linen for effortless everyday elegance.",
            image: "./Products/Cordset/cordset (1).jpg",
            fallback: "./Categories/cordset.jpg.jpeg",
            alt: "Mauve Muse Cordset — Premium Short Cordset"
          },
          {
            id: "ruby-regale-cordset",
            title: "Ruby Regale Cordset",
            name: "Ruby Regale Cordset",
            sub: "Premium Short Cordset",
            price: 55,
            fabric: "Poly Linen",
            fit: "M – XXL",
            sizes: ["M","L","XL","XXL"],
            copy: "Soft and flowy poly linen for effortless everyday elegance.",
            image: "./Products/Cordset/cordset (2).jpg",
            fallback: "./Categories/cordset.jpg.jpeg",
            alt: "Ruby Regale Cordset — Premium Short Cordset"
          },
          {
            id: "lilac-velvet-cordset",
            title: "Lilac Velvet Cordset",
            name: "Lilac Velvet Cordset",
            sub: "Premium Short Cordset",
            price: 55,
            fabric: "Poly Linen",
            fit: "M – XXL",
            sizes: ["M","L","XL","XXL"],
            copy: "Soft and flowy poly linen for effortless everyday elegance.",
            image: "./Products/Cordset/cordset (3).jpg",
            fallback: "./Categories/cordset.jpg.jpeg",
            alt: "Lilac Velvet Cordset — Premium Short Cordset"
          },
          {
            id: "rose-po-me-cordset",
            title: "Rose Poème Cordset",
            name: "Rose Poème Cordset",
            sub: "Premium Short Cordset",
            price: 55,
            fabric: "Poly Linen",
            fit: "M – XXL",
            sizes: ["M","L","XL","XXL"],
            copy: "Soft and flowy poly linen for effortless everyday elegance.",
            image: "./Products/Cordset/cordset (4).jpg",
            fallback: "./Categories/cordset.jpg.jpeg",
            alt: "Rose Poème Cordset — Premium Short Cordset"
          },
          {
            id: "black-cuff-sleeve-long-co-ord-set",
            title: "Black Cuff Sleeve Long Co-ord Set",
            name: "Black Cuff Sleeve Long Co-ord Set",
            sub: "Premium Long Cordset",
            price: 59,
            fabric: "",
            fit: "M – XXL",
            sizes: ["M","L","XL","XXL"],
            copy: "Elegant long co-ord set with full-length cuff sleeves — a relaxed top cut to pair with its matching trousers.",
            image: "./Products/Cordset/Long Sleeve Cordset/sleevecordset (1).jpeg",
            fallback: "./Categories/cordset.jpg.jpeg",
            alt: "Black Cuff Sleeve Long Co-ord Set — Premium Long Cordset"
          },
          {
            id: "olive-cuff-sleeve-long-co-ord-set",
            title: "Olive Cuff Sleeve Long Co-ord Set",
            name: "Olive Cuff Sleeve Long Co-ord Set",
            sub: "Premium Long Cordset",
            price: 59,
            fabric: "",
            fit: "M – XXL",
            sizes: ["M","L","XL","XXL"],
            copy: "Elegant long co-ord set with full-length cuff sleeves — a relaxed top cut to pair with its matching trousers.",
            image: "./Products/Cordset/Long Sleeve Cordset/sleevecordset (2).jpeg",
            fallback: "./Categories/cordset.jpg.jpeg",
            alt: "Olive Cuff Sleeve Long Co-ord Set — Premium Long Cordset"
          },
          {
            id: "brown-cuff-sleeve-long-co-ord-set",
            title: "Brown Cuff Sleeve Long Co-ord Set",
            name: "Brown Cuff Sleeve Long Co-ord Set",
            sub: "Premium Long Cordset",
            price: 59,
            fabric: "",
            fit: "M – XXL",
            sizes: ["M","L","XL","XXL"],
            copy: "Elegant long co-ord set with full-length cuff sleeves — a relaxed top cut to pair with its matching trousers.",
            image: "./Products/Cordset/Long Sleeve Cordset/sleevecordset (3).jpeg",
            fallback: "./Categories/cordset.jpg.jpeg",
            alt: "Brown Cuff Sleeve Long Co-ord Set — Premium Long Cordset"
          },
          {
            id: "blue-cuff-sleeve-long-co-ord-set",
            title: "Blue Cuff Sleeve Long Co-ord Set",
            name: "Blue Cuff Sleeve Long Co-ord Set",
            sub: "Premium Long Cordset",
            price: 59,
            fabric: "",
            fit: "M – XXL",
            sizes: ["M","L","XL","XXL"],
            copy: "Elegant long co-ord set with full-length cuff sleeves — a relaxed top cut to pair with its matching trousers.",
            image: "./Products/Cordset/Long Sleeve Cordset/sleevecordset (5).jpeg",
            fallback: "./Categories/cordset.jpg.jpeg",
            alt: "Blue Cuff Sleeve Long Co-ord Set — Premium Long Cordset"
          },
          {
            id: "pink-cuff-sleeve-long-co-ord-set",
            title: "Pink Cuff Sleeve Long Co-ord Set",
            name: "Pink Cuff Sleeve Long Co-ord Set",
            sub: "Premium Long Cordset",
            price: 55,
            fabric: "",
            fit: "M – XXL",
            sizes: ["M","L","XL","XXL"],
            copy: "Elegant long co-ord set with full-length cuff sleeves — a relaxed top cut to pair with its matching trousers.",
            image: "./Products/Cordset/Long Sleeve Cordset/sleevecordset (4).jpeg",
            fallback: "./Categories/cordset.jpg.jpeg",
            alt: "Pink Cuff Sleeve Long Co-ord Set — Premium Long Cordset"
          }
        ]
      },
      /* ---------------- NIGHTWEAR ---------------- */
      {
        key: "nightwear",
        name: "Nightwear",
        crumb: "NIGHTWEAR",
        subtitle: "Sleep in luxury.",
        eyebrow: "NIGHTWEAR",
        viewAll: "collections.html?cat=NIGHTWEAR",
        thumb: "./Collections/Name/nightwearcollection.jpg",
        thumbFallback: "./Categories/nightwear.jpg",
        subs: [
          "Pyjama Set",
          "Night Gowns"
        ],
        looks: [
          {
            id: "pink-geometric-ribbed-nightwear-set",
            title: "Pink Geometric Ribbed Nightwear Set",
            name: "Pink Geometric Ribbed Nightwear Set",
            sub: "Pyjama Set",
            price: 25,
            fabric: "Ribbed Fabric",
            fit: "Free Size",
            sizes: ["Free Size"],
            copy: "A ribbed two-piece nightwear set in a soft pink geometric print — relaxed top and matching bottoms designed for effortless, breathable comfort.",
            image: "./Products/Nightwear/nightdress (1).jpeg",
            fallback: "./Categories/nightwear.jpg",
            alt: "Pink Geometric Ribbed Nightwear Set — Pyjama Set"
          },
          {
            id: "green-maze-ribbed-nightwear-set",
            title: "Green Maze Ribbed Nightwear Set",
            name: "Green Maze Ribbed Nightwear Set",
            sub: "Pyjama Set",
            price: 25,
            fabric: "Ribbed Fabric",
            fit: "Free Size",
            sizes: ["Free Size"],
            copy: "A ribbed two-piece nightwear set in a fresh green maze print — relaxed top and matching bottoms designed for effortless, breathable comfort.",
            image: "./Products/Nightwear/nightdress (2).jpeg",
            fallback: "./Categories/nightwear.jpg",
            alt: "Green Maze Ribbed Nightwear Set — Pyjama Set"
          },
          {
            id: "peach-maze-ribbed-nightwear-set",
            title: "Peach Maze Ribbed Nightwear Set",
            name: "Peach Maze Ribbed Nightwear Set",
            sub: "Pyjama Set",
            price: 25,
            fabric: "Ribbed Fabric",
            fit: "Free Size",
            sizes: ["Free Size"],
            copy: "A ribbed two-piece nightwear set in a warm peach maze print — relaxed top and matching bottoms designed for effortless, breathable comfort.",
            image: "./Products/Nightwear/nightdress (3).jpeg",
            fallback: "./Categories/nightwear.jpg",
            alt: "Peach Maze Ribbed Nightwear Set — Pyjama Set"
          }
        ]
      },
      /* ---------------- HIJABS ---------------- */
      {
        key: "hijabs",
        name: "Hijabs",
        crumb: "HIJABS",
        subtitle: "Elegance in modesty.",
        eyebrow: "HIJABS",
        viewAll: "collections.html?cat=HIJABS",
        thumb: "./Collections/Name/hijabscollection.jpg",
        thumbFallback: "./Categories/hijabs.jpg",
        subs: [
          "Jersey Hijabs",
          "Chiffon Hijabs",
          "Shimmer Hijab",
          "Printed Hijab"
        ],
        looks: [
          {
            id: "burgundy",
            title: "Burgundy",
            name: "Burgundy",
            sub: "Jersey Hijabs",
            price: 15,
            fabric: "",
            fit: "One Size",
            sizes: ["One Size"],
            copy: "Crafted from ultra-soft, breathable jersey fabric with a flawless drape for all-day comfort and effortless styling.",
            image: "./Products/Hijabs/Jersey Hijabs/hijab (1).jpeg",
            fallback: "./Categories/hijabs.jpg",
            alt: "Burgundy — Jersey Hijabs"
          },
          {
            id: "pearl-grey",
            title: "Pearl Grey",
            name: "Pearl Grey",
            sub: "Jersey Hijabs",
            price: 15,
            fabric: "",
            fit: "One Size",
            sizes: ["One Size"],
            copy: "Crafted from ultra-soft, breathable jersey fabric with a flawless drape for all-day comfort and effortless styling.",
            image: "./Products/Hijabs/Jersey Hijabs/hijab (2).jpeg",
            fallback: "./Categories/hijabs.jpg",
            alt: "Pearl Grey — Jersey Hijabs"
          },
          {
            id: "rust",
            title: "Rust",
            name: "Rust",
            sub: "Jersey Hijabs",
            price: 15,
            fabric: "",
            fit: "One Size",
            sizes: ["One Size"],
            copy: "Crafted from ultra-soft, breathable jersey fabric with a flawless drape for all-day comfort and effortless styling.",
            image: "./Products/Hijabs/Jersey Hijabs/hijab (3).jpeg",
            fallback: "./Categories/hijabs.jpg",
            alt: "Rust — Jersey Hijabs"
          },
          {
            id: "nude-beige",
            title: "Nude Beige",
            name: "Nude Beige",
            sub: "Jersey Hijabs",
            price: 15,
            fabric: "",
            fit: "One Size",
            sizes: ["One Size"],
            copy: "Crafted from ultra-soft, breathable jersey fabric with a flawless drape for all-day comfort and effortless styling.",
            image: "./Products/Hijabs/Jersey Hijabs/hijab (4).jpeg",
            fallback: "./Categories/hijabs.jpg",
            alt: "Nude Beige — Jersey Hijabs"
          },
          {
            id: "olive-gold",
            title: "Olive Gold",
            name: "Olive Gold",
            sub: "Jersey Hijabs",
            price: 15,
            fabric: "",
            fit: "One Size",
            sizes: ["One Size"],
            copy: "Crafted from ultra-soft, breathable jersey fabric with a flawless drape for all-day comfort and effortless styling.",
            image: "./Products/Hijabs/Jersey Hijabs/hijab (5).jpeg",
            fallback: "./Categories/hijabs.jpg",
            alt: "Olive Gold — Jersey Hijabs"
          },
          {
            id: "blush-pink",
            title: "Blush Pink",
            name: "Blush Pink",
            sub: "Jersey Hijabs",
            price: 15,
            fabric: "",
            fit: "One Size",
            sizes: ["One Size"],
            copy: "Crafted from ultra-soft, breathable jersey fabric with a flawless drape for all-day comfort and effortless styling.",
            image: "./Products/Hijabs/Jersey Hijabs/hijab (6).jpeg",
            fallback: "./Categories/hijabs.jpg",
            alt: "Blush Pink — Jersey Hijabs"
          },
          {
            id: "dusty-rose",
            title: "Dusty Rose",
            name: "Dusty Rose",
            sub: "Jersey Hijabs",
            price: 15,
            fabric: "",
            fit: "One Size",
            sizes: ["One Size"],
            copy: "Crafted from ultra-soft, breathable jersey fabric with a flawless drape for all-day comfort and effortless styling.",
            image: "./Products/Hijabs/Jersey Hijabs/hijab (7).jpeg",
            fallback: "./Categories/hijabs.jpg",
            alt: "Dusty Rose — Jersey Hijabs"
          },
          {
            id: "sage-green",
            title: "Sage Green",
            name: "Sage Green",
            sub: "Jersey Hijabs",
            price: 15,
            fabric: "",
            fit: "One Size",
            sizes: ["One Size"],
            copy: "Crafted from ultra-soft, breathable jersey fabric with a flawless drape for all-day comfort and effortless styling.",
            image: "./Products/Hijabs/Jersey Hijabs/hijab (8).jpeg",
            fallback: "./Categories/hijabs.jpg",
            alt: "Sage Green — Jersey Hijabs"
          },
          {
            id: "powder-blue",
            title: "Powder Blue",
            name: "Powder Blue",
            sub: "Jersey Hijabs",
            price: 15,
            fabric: "",
            fit: "One Size",
            sizes: ["One Size"],
            copy: "Crafted from ultra-soft, breathable jersey fabric with a flawless drape for all-day comfort and effortless styling.",
            image: "./Products/Hijabs/Jersey Hijabs/hijab (9).jpeg",
            fallback: "./Categories/hijabs.jpg",
            alt: "Powder Blue — Jersey Hijabs"
          },
          {
            id: "mocha",
            title: "Mocha",
            name: "Mocha",
            sub: "Jersey Hijabs",
            price: 15,
            fabric: "",
            fit: "One Size",
            sizes: ["One Size"],
            copy: "Crafted from ultra-soft, breathable jersey fabric with a flawless drape for all-day comfort and effortless styling.",
            image: "./Products/Hijabs/Jersey Hijabs/hijab (10).jpeg",
            fallback: "./Categories/hijabs.jpg",
            alt: "Mocha — Jersey Hijabs"
          },
          {
            id: "deep-teal",
            title: "Deep Teal",
            name: "Deep Teal",
            sub: "Jersey Hijabs",
            price: 15,
            fabric: "",
            fit: "One Size",
            sizes: ["One Size"],
            copy: "Crafted from ultra-soft, breathable jersey fabric with a flawless drape for all-day comfort and effortless styling.",
            image: "./Products/Hijabs/Jersey Hijabs/hijab (11).jpeg",
            fallback: "./Categories/hijabs.jpg",
            alt: "Deep Teal — Jersey Hijabs"
          },
          {
            id: "deep-violet",
            title: "Deep Violet",
            name: "Deep Violet",
            sub: "Jersey Hijabs",
            price: 15,
            fabric: "",
            fit: "One Size",
            sizes: ["One Size"],
            copy: "Crafted from ultra-soft, breathable jersey fabric with a flawless drape for all-day comfort and effortless styling.",
            image: "./Products/Hijabs/Jersey Hijabs/hijab (12).jpeg",
            fallback: "./Categories/hijabs.jpg",
            alt: "Deep Violet — Jersey Hijabs"
          },
          {
            id: "moja-dusty-mauve-shawl",
            title: "MOJA Dusty Mauve Shawl",
            name: "MOJA Dusty Mauve Shawl",
            sub: "Chiffon Hijabs",
            price: 15,
            fabric: "Chiffon",
            fit: "One Size",
            sizes: ["One Size"],
            copy: "Crafted from soft-pleated airy chiffon with a gentle sheen and fluid drape — light, elegant and effortless to style all day.",
            image: "./Products/Hijabs/Chiffon Hijabs/chiffonhijabs (1).jpeg",
            fallback: "./Categories/hijabs.jpg",
            alt: "MOJA Dusty Mauve Shawl — Chiffon Hijabs"
          },
          {
            id: "moja-coral-rose-shawl",
            title: "MOJA Coral Rose Shawl",
            name: "MOJA Coral Rose Shawl",
            sub: "Chiffon Hijabs",
            price: 15,
            fabric: "Chiffon",
            fit: "One Size",
            sizes: ["One Size"],
            copy: "Crafted from soft-pleated airy chiffon with a gentle sheen and fluid drape — light, elegant and effortless to style all day.",
            image: "./Products/Hijabs/Chiffon Hijabs/chiffonhijabs (2).jpeg",
            fallback: "./Categories/hijabs.jpg",
            alt: "MOJA Coral Rose Shawl — Chiffon Hijabs"
          },
          {
            id: "moja-classic-red-shawl",
            title: "MOJA Classic Red Shawl",
            name: "MOJA Classic Red Shawl",
            sub: "Chiffon Hijabs",
            price: 15,
            fabric: "Chiffon",
            fit: "One Size",
            sizes: ["One Size"],
            copy: "Crafted from soft-pleated airy chiffon with a gentle sheen and fluid drape — light, elegant and effortless to style all day.",
            image: "./Products/Hijabs/Chiffon Hijabs/chiffonhijabs (3).jpeg",
            fallback: "./Categories/hijabs.jpg",
            alt: "MOJA Classic Red Shawl — Chiffon Hijabs"
          },
          {
            id: "moja-deep-plum-shawl",
            title: "MOJA Deep Plum Shawl",
            name: "MOJA Deep Plum Shawl",
            sub: "Chiffon Hijabs",
            price: 15,
            fabric: "Chiffon",
            fit: "One Size",
            sizes: ["One Size"],
            copy: "Crafted from soft-pleated airy chiffon with a gentle sheen and fluid drape — light, elegant and effortless to style all day.",
            image: "./Products/Hijabs/Chiffon Hijabs/chiffonhijabs (4).jpeg",
            fallback: "./Categories/hijabs.jpg",
            alt: "MOJA Deep Plum Shawl — Chiffon Hijabs"
          },
          {
            id: "moja-peach-nude-shawl",
            title: "MOJA Peach Nude Shawl",
            name: "MOJA Peach Nude Shawl",
            sub: "Chiffon Hijabs",
            price: 15,
            fabric: "Chiffon",
            fit: "One Size",
            sizes: ["One Size"],
            copy: "Crafted from soft-pleated airy chiffon with a gentle sheen and fluid drape — light, elegant and effortless to style all day.",
            image: "./Products/Hijabs/Chiffon Hijabs/chiffonhijabs (5).jpeg",
            fallback: "./Categories/hijabs.jpg",
            alt: "MOJA Peach Nude Shawl — Chiffon Hijabs"
          },
          {
            id: "moja-soft-lilac-shawl",
            title: "MOJA Soft Lilac Shawl",
            name: "MOJA Soft Lilac Shawl",
            sub: "Chiffon Hijabs",
            price: 15,
            fabric: "Chiffon",
            fit: "One Size",
            sizes: ["One Size"],
            copy: "Crafted from soft-pleated airy chiffon with a gentle sheen and fluid drape — light, elegant and effortless to style all day.",
            image: "./Products/Hijabs/Chiffon Hijabs/chiffonhijabs (6).jpeg",
            fallback: "./Categories/hijabs.jpg",
            alt: "MOJA Soft Lilac Shawl — Chiffon Hijabs"
          },
          {
            id: "moja-rust-brown-shawl",
            title: "MOJA Rust Brown Shawl",
            name: "MOJA Rust Brown Shawl",
            sub: "Chiffon Hijabs",
            price: 15,
            fabric: "Chiffon",
            fit: "One Size",
            sizes: ["One Size"],
            copy: "Crafted from soft-pleated airy chiffon with a gentle sheen and fluid drape — light, elegant and effortless to style all day.",
            image: "./Products/Hijabs/Chiffon Hijabs/chiffonhijabs (7).jpeg",
            fallback: "./Categories/hijabs.jpg",
            alt: "MOJA Rust Brown Shawl — Chiffon Hijabs"
          },
          {
            id: "moja-baby-pink-shawl",
            title: "MOJA Baby Pink Shawl",
            name: "MOJA Baby Pink Shawl",
            sub: "Chiffon Hijabs",
            price: 15,
            fabric: "Chiffon",
            fit: "One Size",
            sizes: ["One Size"],
            copy: "Crafted from soft-pleated airy chiffon with a gentle sheen and fluid drape — light, elegant and effortless to style all day.",
            image: "./Products/Hijabs/Chiffon Hijabs/chiffonhijabs (8).jpeg",
            fallback: "./Categories/hijabs.jpg",
            alt: "MOJA Baby Pink Shawl — Chiffon Hijabs"
          },
          {
            id: "moja-caramel-shawl",
            title: "MOJA Caramel Shawl",
            name: "MOJA Caramel Shawl",
            sub: "Chiffon Hijabs",
            price: 15,
            fabric: "Chiffon",
            fit: "One Size",
            sizes: ["One Size"],
            copy: "Crafted from soft-pleated airy chiffon with a gentle sheen and fluid drape — light, elegant and effortless to style all day.",
            image: "./Products/Hijabs/Chiffon Hijabs/chiffonhijabs (9).jpeg",
            fallback: "./Categories/hijabs.jpg",
            alt: "MOJA Caramel Shawl — Chiffon Hijabs"
          },
          {
            id: "moja-blush-pink-shawl",
            title: "MOJA Blush Pink Shawl",
            name: "MOJA Blush Pink Shawl",
            sub: "Chiffon Hijabs",
            price: 15,
            fabric: "Chiffon",
            fit: "One Size",
            sizes: ["One Size"],
            copy: "Crafted from soft-pleated airy chiffon with a gentle sheen and fluid drape — light, elegant and effortless to style all day.",
            image: "./Products/Hijabs/Chiffon Hijabs/chiffonhijabs (10).jpeg",
            fallback: "./Categories/hijabs.jpg",
            alt: "MOJA Blush Pink Shawl — Chiffon Hijabs"
          }
        ]
      },
      /* ---------------- PRAYER WEAR ---------------- */
      {
        key: "prayerwear",
        name: "Prayer Wear",
        crumb: "PRAYER WEAR",
        subtitle: "Graceful devotion.",
        eyebrow: "PRAYER WEAR",
        viewAll: "collections.html?cat=PRAYER%20WEAR",
        thumb: "./Collections/Name/prayerwearcollection.jpg",
        thumbFallback: "./Categories/prayerwear.jpg",
        subs: [
          "Adult Prayer Dress",
          "Kids Prayer Wear"
        ],
        looks: [
          {
            id: "women-s-lace-cuff-prayer-dress-navy-blue",
            title: "Women's Lace Cuff Prayer Dress – Navy Blue",
            name: "Women's Lace Cuff Prayer Dress – Navy Blue",
            sub: "Adult Prayer Dress",
            price: 45,
            fabric: "Premium Soft Fabric",
            fit: "Free Size",
            sizes: ["Free Size"],
            copy: "Flowy and soft premium material designed for comfortable prayer wear.",
            image: "./Products/Prayer Wear/prayerwear (6).jpeg",
            fallback: "./Categories/prayerwear.jpg",
            alt: "Women's Lace Cuff Prayer Dress – Navy Blue — Adult Prayer Dress"
          },
          {
            id: "women-s-lace-cuff-prayer-dress-dusty-lavender",
            title: "Women's Lace Cuff Prayer Dress – Dusty Lavender",
            name: "Women's Lace Cuff Prayer Dress – Dusty Lavender",
            sub: "Adult Prayer Dress",
            price: 45,
            fabric: "Premium Soft Fabric",
            fit: "Free Size",
            sizes: ["Free Size"],
            copy: "Flowy and soft premium material designed for comfortable prayer wear.",
            image: "./Products/Prayer Wear/prayerwear (5).jpeg",
            fallback: "./Categories/prayerwear.jpg",
            alt: "Women's Lace Cuff Prayer Dress – Dusty Lavender — Adult Prayer Dress"
          },
          {
            id: "women-s-lace-cuff-prayer-dress-light-khaki",
            title: "Women's Lace Cuff Prayer Dress – Light Khaki",
            name: "Women's Lace Cuff Prayer Dress – Light Khaki",
            sub: "Adult Prayer Dress",
            price: 45,
            fabric: "Premium Soft Fabric",
            fit: "Free Size",
            sizes: ["Free Size"],
            copy: "Flowy and soft premium material designed for comfortable prayer wear.",
            image: "./Products/Prayer Wear/prayerwear (7).jpeg",
            fallback: "./Categories/prayerwear.jpg",
            alt: "Women's Lace Cuff Prayer Dress – Light Khaki — Adult Prayer Dress"
          },
          {
            id: "women-s-lace-cuff-prayer-dress-pure-white",
            title: "Women's Lace Cuff Prayer Dress – Pure White",
            name: "Women's Lace Cuff Prayer Dress – Pure White",
            sub: "Adult Prayer Dress",
            price: 45,
            fabric: "Premium Soft Fabric",
            fit: "Free Size",
            sizes: ["Free Size"],
            copy: "Flowy and soft premium material designed for comfortable prayer wear.",
            image: "./Products/Prayer Wear/prayerwear (1).jpeg",
            fallback: "./Categories/prayerwear.jpg",
            alt: "Women's Lace Cuff Prayer Dress – Pure White — Adult Prayer Dress"
          },
          {
            id: "women-s-lace-cuff-prayer-dress-ivory-dawn",
            title: "Women's Lace Cuff Prayer Dress – Ivory Dawn",
            name: "Women's Lace Cuff Prayer Dress – Ivory Dawn",
            sub: "Adult Prayer Dress",
            price: 45,
            fabric: "Premium Soft Fabric",
            fit: "Free Size",
            sizes: ["Free Size"],
            copy: "Flowy and soft premium material designed for comfortable prayer wear.",
            image: "./Products/Prayer Wear/prayerwear (2).jpeg",
            fallback: "./Categories/prayerwear.jpg",
            alt: "Women's Lace Cuff Prayer Dress – Ivory Dawn — Adult Prayer Dress"
          },
          {
            id: "women-s-lace-cuff-prayer-dress-rose-petal",
            title: "Women's Lace Cuff Prayer Dress – Rose Petal",
            name: "Women's Lace Cuff Prayer Dress – Rose Petal",
            sub: "Adult Prayer Dress",
            price: 45,
            fabric: "Premium Soft Fabric",
            fit: "Free Size",
            sizes: ["Free Size"],
            copy: "Flowy and soft premium material designed for comfortable prayer wear.",
            image: "./Products/Prayer Wear/prayerwear (3).jpeg",
            fallback: "./Categories/prayerwear.jpg",
            alt: "Women's Lace Cuff Prayer Dress – Rose Petal — Adult Prayer Dress"
          },
          {
            id: "women-s-lace-cuff-prayer-dress-aqua-tranquil",
            title: "Women's Lace Cuff Prayer Dress – Aqua Tranquil",
            name: "Women's Lace Cuff Prayer Dress – Aqua Tranquil",
            sub: "Adult Prayer Dress",
            price: 45,
            fabric: "Premium Soft Fabric",
            fit: "Free Size",
            sizes: ["Free Size"],
            copy: "Flowy and soft premium material designed for comfortable prayer wear.",
            image: "./Products/Prayer Wear/prayerwear (4).jpeg",
            fallback: "./Categories/prayerwear.jpg",
            alt: "Women's Lace Cuff Prayer Dress – Aqua Tranquil — Adult Prayer Dress"
          },
          {
            id: "girls-lace-cuff-prayer-dress-navy-blue",
            title: "Girls' Lace Cuff Prayer Dress – Navy Blue",
            name: "Girls' Lace Cuff Prayer Dress – Navy Blue",
            sub: "Kids Prayer Wear",
            price: 35,
            fabric: "Premium Soft Fabric",
            fit: "Free Size",
            sizes: ["Free Size"],
            copy: "Flowy and soft premium material designed for kids prayer wear.",
            image: "./Products/Prayer Wear/Kids Prayer wear/kids9to14/kidsprayerwear9to14 (1).jpeg",
            fallback: "./Categories/prayerwear.jpg",
            alt: "Girls' Lace Cuff Prayer Dress – Navy Blue — Kids Prayer Wear"
          },
          {
            id: "girls-lace-cuff-prayer-dress-dusty-lavender",
            title: "Girls' Lace Cuff Prayer Dress – Dusty Lavender",
            name: "Girls' Lace Cuff Prayer Dress – Dusty Lavender",
            sub: "Kids Prayer Wear",
            price: 35,
            fabric: "Premium Soft Fabric",
            fit: "Free Size",
            sizes: ["Free Size"],
            copy: "Flowy and soft premium material designed for kids prayer wear.",
            image: "./Products/Prayer Wear/Kids Prayer wear/kids9to14/kidsprayerwear9to14 (3).jpeg",
            fallback: "./Categories/prayerwear.jpg",
            alt: "Girls' Lace Cuff Prayer Dress – Dusty Lavender — Kids Prayer Wear"
          },
          {
            id: "girls-lace-cuff-prayer-dress-light-khaki",
            title: "Girls' Lace Cuff Prayer Dress – Light Khaki",
            name: "Girls' Lace Cuff Prayer Dress – Light Khaki",
            sub: "Kids Prayer Wear",
            price: 35,
            fabric: "Premium Soft Fabric",
            fit: "Free Size",
            sizes: ["Free Size"],
            copy: "Flowy and soft premium material designed for kids prayer wear.",
            image: "./Products/Prayer Wear/Kids Prayer wear/kids9to14/kidsprayerwear9to14 (2).jpeg",
            fallback: "./Categories/prayerwear.jpg",
            alt: "Girls' Lace Cuff Prayer Dress – Light Khaki — Kids Prayer Wear"
          },
          {
            id: "toddler-lace-prayer-dress-lime-green",
            title: "Toddler Lace Prayer Dress – Lime Green",
            name: "Toddler Lace Prayer Dress – Lime Green",
            sub: "Kids Prayer Wear",
            price: 35,
            fabric: "Premium Soft Fabric",
            fit: "Free Size",
            sizes: ["Free Size"],
            copy: "Full-length, straight-cut prayer dress with attached head covering, lace chest detail, and elasticated lace cuffs.",
            image: "./Products/Prayer Wear/Kids Prayer wear/kids3to4/kidsprayerwear3to4 (2).jpeg",
            fallback: "./Categories/prayerwear.jpg",
            alt: "Toddler Lace Prayer Dress – Lime Green — Kids Prayer Wear"
          },
          {
            id: "toddler-lace-prayer-dress-coral-pink",
            title: "Toddler Lace Prayer Dress – Coral Pink",
            name: "Toddler Lace Prayer Dress – Coral Pink",
            sub: "Kids Prayer Wear",
            price: 35,
            fabric: "Premium Soft Fabric",
            fit: "Free Size",
            sizes: ["Free Size"],
            copy: "Full-length, straight-cut prayer dress with attached head covering, lace chest detail, and elasticated lace cuffs.",
            image: "./Products/Prayer Wear/Kids Prayer wear/kids3to4/kidsprayerwear3to4 (3).jpeg",
            fallback: "./Categories/prayerwear.jpg",
            alt: "Toddler Lace Prayer Dress – Coral Pink — Kids Prayer Wear"
          },
          {
            id: "toddler-lace-prayer-dress-beige",
            title: "Toddler Lace Prayer Dress – Beige",
            name: "Toddler Lace Prayer Dress – Beige",
            sub: "Kids Prayer Wear",
            price: 35,
            fabric: "Premium Soft Fabric",
            fit: "Free Size",
            sizes: ["Free Size"],
            copy: "Full-length, straight-cut prayer dress with attached head covering, lace chest detail, and elasticated lace cuffs.",
            image: "./Products/Prayer Wear/Kids Prayer wear/kids3to4/kidsprayerwear3to4 (1).jpeg",
            fallback: "./Categories/prayerwear.jpg",
            alt: "Toddler Lace Prayer Dress – Beige — Kids Prayer Wear"
          },
          {
            id: "girls-lace-prayer-dress-coral-pink",
            title: "Girls' Lace Prayer Dress – Coral Pink",
            name: "Girls' Lace Prayer Dress – Coral Pink",
            sub: "Kids Prayer Wear",
            price: 35,
            fabric: "Premium Soft Fabric",
            fit: "Free Size",
            sizes: ["Free Size"],
            copy: "Full-length, straight-cut prayer dress with attached head covering, lace chest detail, and elasticated lace cuffs.",
            image: "./Products/Prayer Wear/Kids Prayer wear/kids5to6/kidsprayerwear5to6 (2).jpeg",
            fallback: "./Categories/prayerwear.jpg",
            alt: "Girls' Lace Prayer Dress – Coral Pink — Kids Prayer Wear"
          },
          {
            id: "girls-lace-prayer-dress-lime-green",
            title: "Girls' Lace Prayer Dress – Lime Green",
            name: "Girls' Lace Prayer Dress – Lime Green",
            sub: "Kids Prayer Wear",
            price: 35,
            fabric: "Premium Soft Fabric",
            fit: "Free Size",
            sizes: ["Free Size"],
            copy: "Full-length, straight-cut prayer dress with attached head covering, lace chest detail, and elasticated lace cuffs.",
            image: "./Products/Prayer Wear/Kids Prayer wear/kids5to6/kidsprayerwear5to6 (4).jpeg",
            fallback: "./Categories/prayerwear.jpg",
            alt: "Girls' Lace Prayer Dress – Lime Green — Kids Prayer Wear"
          },
          {
            id: "girls-lace-prayer-dress-light-grey",
            title: "Girls' Lace Prayer Dress – Light Grey",
            name: "Girls' Lace Prayer Dress – Light Grey",
            sub: "Kids Prayer Wear",
            price: 35,
            fabric: "Premium Soft Fabric",
            fit: "Free Size",
            sizes: ["Free Size"],
            copy: "Full-length, straight-cut prayer dress with attached head covering, lace chest detail, and elasticated lace cuffs.",
            image: "./Products/Prayer Wear/Kids Prayer wear/kids5to6/kidsprayerwear5to6 (1).jpeg",
            fallback: "./Categories/prayerwear.jpg",
            alt: "Girls' Lace Prayer Dress – Light Grey — Kids Prayer Wear"
          },
          {
            id: "girls-lace-prayer-dress-slate-grey",
            title: "Girls' Lace Prayer Dress – Slate Grey",
            name: "Girls' Lace Prayer Dress – Slate Grey",
            sub: "Kids Prayer Wear",
            price: 35,
            fabric: "Premium Soft Fabric",
            fit: "Free Size",
            sizes: ["Free Size"],
            copy: "Full-length, straight-cut prayer dress with attached head covering, lace chest detail, and elasticated lace cuffs.",
            image: "./Products/Prayer Wear/Kids Prayer wear/kids5to6/kidsprayerwear5to6 (3).jpeg",
            fallback: "./Categories/prayerwear.jpg",
            alt: "Girls' Lace Prayer Dress – Slate Grey — Kids Prayer Wear"
          },
          {
            id: "girls-lace-prayer-dress-turquoise-blue",
            title: "Girls' Lace Prayer Dress – Turquoise Blue",
            name: "Girls' Lace Prayer Dress – Turquoise Blue",
            sub: "Kids Prayer Wear",
            price: 35,
            fabric: "Premium Soft Fabric",
            fit: "Free Size",
            sizes: ["Free Size"],
            copy: "Full-length, straight-cut prayer dress with attached head covering, lace chest detail, and elasticated lace cuffs.",
            image: "./Products/Prayer Wear/Kids Prayer wear/kids7to8/kidsprayerwear7to8 (1).jpeg",
            fallback: "./Categories/prayerwear.jpg",
            alt: "Girls' Lace Prayer Dress – Turquoise Blue — Kids Prayer Wear"
          },
          {
            id: "girls-lace-prayer-dress-coral-pink-2",
            title: "Girls' Lace Prayer Dress – Coral Pink",
            name: "Girls' Lace Prayer Dress – Coral Pink",
            sub: "Kids Prayer Wear",
            price: 35,
            fabric: "Premium Soft Fabric",
            fit: "Free Size",
            sizes: ["Free Size"],
            copy: "Full-length, straight-cut prayer dress with attached head covering, lace chest detail, and elasticated lace cuffs.",
            image: "./Products/Prayer Wear/Kids Prayer wear/kids7to8/kidsprayerwear7to8 (3).jpeg",
            fallback: "./Categories/prayerwear.jpg",
            alt: "Girls' Lace Prayer Dress – Coral Pink — Kids Prayer Wear"
          },
          {
            id: "girls-lace-prayer-dress-olive-green",
            title: "Girls' Lace Prayer Dress – Olive Green",
            name: "Girls' Lace Prayer Dress – Olive Green",
            sub: "Kids Prayer Wear",
            price: 35,
            fabric: "Premium Soft Fabric",
            fit: "Free Size",
            sizes: ["Free Size"],
            copy: "Full-length, straight-cut prayer dress with attached head covering, lace chest detail, and elasticated lace cuffs.",
            image: "./Products/Prayer Wear/Kids Prayer wear/kids7to8/kidsprayerwear7to8 (2).jpeg",
            fallback: "./Categories/prayerwear.jpg",
            alt: "Girls' Lace Prayer Dress – Olive Green — Kids Prayer Wear"
          }
        ]
      },
      /* ---------------- ACCESSORIES ---------------- */
      {
        key: "accessories",
        name: "Accessories",
        crumb: "ACCESSORIES",
        subtitle: "The finishing touch.",
        eyebrow: "ACCESSORIES",
        viewAll: "collections.html?cat=ACCESSORIES",
        thumb: "./Categories/accessories.jpg.jpeg",
        thumbFallback: "./Categories/accessories.jpg.jpeg",
        subs: [
          "Sleeve Covers",
          "Other Accessories"
        ],
        looks: [
          {
            id: "cream-shoulder-sleeve-inner",
            title: "Cream Shoulder Sleeve Inner",
            name: "Cream Shoulder Sleeve Inner",
            sub: "Sleeve Covers",
            price: 10,
            fabric: "",
            fit: "Free Size",
            sizes: ["Free Size"],
            copy: "A discreet shoulder sleeve inner that keeps the silhouette smooth beneath any abaya or kaftan — soft on the skin, breathable through the day, and fully washable.",
            image: "./Products/Accessories/Sleeve Covers/sleevecovers (1).jpeg",
            fallback: "./Categories/accessories.jpg.jpeg",
            alt: "Cream Shoulder Sleeve Inner — Sleeve Covers"
          },
          {
            id: "pure-white-shoulder-sleeve-inner",
            title: "Pure White Shoulder Sleeve Inner",
            name: "Pure White Shoulder Sleeve Inner",
            sub: "Sleeve Covers",
            price: 10,
            fabric: "",
            fit: "Free Size",
            sizes: ["Free Size"],
            copy: "A pure white shoulder sleeve inner that keeps the silhouette smooth beneath any abaya or kaftan — soft on the skin, breathable through the day, and fully washable.",
            image: "./Products/Accessories/Sleeve Covers/sleevecovers (2).jpeg",
            fallback: "./Categories/accessories.jpg.jpeg",
            alt: "Pure White Shoulder Sleeve Inner — Sleeve Covers"
          },
          {
            id: "nude-skin-shoulder-sleeve-inner",
            title: "Nude Skin Shoulder Sleeve Inner",
            name: "Nude Skin Shoulder Sleeve Inner",
            sub: "Sleeve Covers",
            price: 10,
            fabric: "",
            fit: "Free Size",
            sizes: ["Free Size"],
            copy: "A nude skin-tone shoulder sleeve inner that keeps the silhouette smooth beneath any abaya or kaftan — soft on the skin, breathable through the day, and fully washable.",
            image: "./Products/Accessories/Sleeve Covers/sleevecovers (3).jpeg",
            fallback: "./Categories/accessories.jpg.jpeg",
            alt: "Nude Skin Shoulder Sleeve Inner — Sleeve Covers"
          },
          {
            id: "moja-mocha-brown-tie-back-cap",
            title: "MOJA Mocha Brown Tie Back Cap",
            name: "MOJA Mocha Brown Tie Back Cap",
            sub: "Other Accessories",
            price: 10,
            fabric: "Jersey Cotton",
            fit: "Free Size",
            sizes: ["One Size"],
            copy: "Soft Jersey Cotton tie back cap with a snug, stretchable fit — breathable, secure and easy to tie for all-day comfort.",
            image: "./Products/Accessories/Other Accessories/otheraccessories (1).jpeg",
            fallback: "./Categories/accessories.jpg.jpeg",
            alt: "MOJA Mocha Brown Tie Back Cap — Other Accessories"
          },
          {
            id: "moja-oak-brown-tie-back-cap",
            title: "MOJA Oak Brown Tie Back Cap",
            name: "MOJA Oak Brown Tie Back Cap",
            sub: "Other Accessories",
            price: 10,
            fabric: "Jersey Cotton",
            fit: "Free Size",
            sizes: ["One Size"],
            copy: "Soft Jersey Cotton tie back cap with a snug, stretchable fit — breathable, secure and easy to tie for all-day comfort.",
            image: "./Products/Accessories/Other Accessories/otheraccessories (2).jpeg",
            fallback: "./Categories/accessories.jpg.jpeg",
            alt: "MOJA Oak Brown Tie Back Cap — Other Accessories"
          },
          {
            id: "moja-antique-brown-tie-back-cap",
            title: "MOJA Antique Brown Tie Back Cap",
            name: "MOJA Antique Brown Tie Back Cap",
            sub: "Other Accessories",
            price: 10,
            fabric: "Jersey Cotton",
            fit: "Free Size",
            sizes: ["One Size"],
            copy: "Soft Jersey Cotton tie back cap with a snug, stretchable fit — breathable, secure and easy to tie for all-day comfort.",
            image: "./Products/Accessories/Other Accessories/otheraccessories (3).jpeg",
            fallback: "./Categories/accessories.jpg.jpeg",
            alt: "MOJA Antique Brown Tie Back Cap — Other Accessories"
          },
          {
            id: "moja-beige-cream-tie-back-cap",
            title: "MOJA Beige Cream Tie Back Cap",
            name: "MOJA Beige Cream Tie Back Cap",
            sub: "Other Accessories",
            price: 10,
            fabric: "Jersey Cotton",
            fit: "Free Size",
            sizes: ["One Size"],
            copy: "Soft Jersey Cotton tie back cap with a snug, stretchable fit — breathable, secure and easy to tie for all-day comfort.",
            image: "./Products/Accessories/Other Accessories/otheraccessories (4).jpeg",
            fallback: "./Categories/accessories.jpg.jpeg",
            alt: "MOJA Beige Cream Tie Back Cap — Other Accessories"
          },
          {
            id: "moja-dusty-brown-tie-back-cap",
            title: "MOJA Dusty Brown Tie Back Cap",
            name: "MOJA Dusty Brown Tie Back Cap",
            sub: "Other Accessories",
            price: 10,
            fabric: "Jersey Cotton",
            fit: "Free Size",
            sizes: ["One Size"],
            copy: "Soft Jersey Cotton tie back cap with a snug, stretchable fit — breathable, secure and easy to tie for all-day comfort.",
            image: "./Products/Accessories/Other Accessories/otheraccessories (5).jpeg",
            fallback: "./Categories/accessories.jpg.jpeg",
            alt: "MOJA Dusty Brown Tie Back Cap — Other Accessories"
          },
          {
            id: "moja-opera-mauve-tie-back-cap",
            title: "MOJA Opera Mauve Tie Back Cap",
            name: "MOJA Opera Mauve Tie Back Cap",
            sub: "Other Accessories",
            price: 10,
            fabric: "Jersey Cotton",
            fit: "Free Size",
            sizes: ["One Size"],
            copy: "Soft Jersey Cotton tie back cap with a snug, stretchable fit — breathable, secure and easy to tie for all-day comfort.",
            image: "./Products/Accessories/Other Accessories/otheraccessories (6).jpeg",
            fallback: "./Categories/accessories.jpg.jpeg",
            alt: "MOJA Opera Mauve Tie Back Cap — Other Accessories"
          },
          {
            id: "moja-rouge-pink-tie-back-cap",
            title: "MOJA Rouge Pink Tie Back Cap",
            name: "MOJA Rouge Pink Tie Back Cap",
            sub: "Other Accessories",
            price: 10,
            fabric: "Jersey Cotton",
            fit: "Free Size",
            sizes: ["One Size"],
            copy: "Soft Jersey Cotton tie back cap with a snug, stretchable fit — breathable, secure and easy to tie for all-day comfort.",
            image: "./Products/Accessories/Other Accessories/otheraccessories (7).jpeg",
            fallback: "./Categories/accessories.jpg.jpeg",
            alt: "MOJA Rouge Pink Tie Back Cap — Other Accessories"
          },
          {
            id: "moja-baby-pink-tie-back-cap",
            title: "MOJA Baby Pink Tie Back Cap",
            name: "MOJA Baby Pink Tie Back Cap",
            sub: "Other Accessories",
            price: 10,
            fabric: "Jersey Cotton",
            fit: "Free Size",
            sizes: ["One Size"],
            copy: "Soft Jersey Cotton tie back cap with a snug, stretchable fit — breathable, secure and easy to tie for all-day comfort.",
            image: "./Products/Accessories/Other Accessories/otheraccessories (8).jpeg",
            fallback: "./Categories/accessories.jpg.jpeg",
            alt: "MOJA Baby Pink Tie Back Cap — Other Accessories"
          },
          {
            id: "moja-peacock-tie-back-cap",
            title: "MOJA Peacock Tie Back Cap",
            name: "MOJA Peacock Tie Back Cap",
            sub: "Other Accessories",
            price: 10,
            fabric: "Jersey Cotton",
            fit: "Free Size",
            sizes: ["One Size"],
            copy: "Soft Jersey Cotton tie back cap with a snug, stretchable fit — breathable, secure and easy to tie for all-day comfort.",
            image: "./Products/Accessories/Other Accessories/otheraccessories (9).jpeg",
            fallback: "./Categories/accessories.jpg.jpeg",
            alt: "MOJA Peacock Tie Back Cap — Other Accessories"
          }
        ]
      },
      /* ---------------- KIDS ---------------- */
      {
        key: "kids",
        name: "Kids",
        crumb: "KIDS",
        subtitle: "Little royalty.",
        eyebrow: "KIDS",
        viewAll: "collections.html?cat=KIDS",
        thumb: "./Categories/kids.jpg.jpeg",
        thumbFallback: "./Categories/kids.jpg.jpeg",
        subs: [
          "Pattupaavada",
          "Frocks"
        ],
        looks: [
          {
            id: "royal-blue-kasavu-pattu-pavada",
            title: "Royal Blue Kasavu Pattu Pavada",
            name: "Royal Blue Kasavu Pattu Pavada",
            sub: "Pattupaavada",
            price: 29,
            fabric: "Kasavu Cotton",
            fit: "Free Size",
            sizes: ["Free Size"],
            copy: "A traditional kasavu pattu pavada cut for little ones — soft cotton weave, an elasticated comfort waist and a gracefully flared skirt.",
            image: "./Products/Kids/Pattupavada/pattupavada3to6/pattupavada3to6 (1).jpeg",
            fallback: "./Categories/kids.jpg.jpeg",
            alt: "Royal Blue Kasavu Pattu Pavada — Pattupaavada"
          },
          {
            id: "rose-pink-kasavu-pattu-pavada",
            title: "Rose Pink Kasavu Pattu Pavada",
            name: "Rose Pink Kasavu Pattu Pavada",
            sub: "Pattupaavada",
            price: 29,
            fabric: "Kasavu Cotton",
            fit: "Free Size",
            sizes: ["Free Size"],
            copy: "A traditional kasavu pattu pavada cut for little ones — soft cotton weave, an elasticated comfort waist and a gracefully flared skirt.",
            image: "./Products/Kids/Pattupavada/pattupavada3to6/pattupavada3to6 (2).jpeg",
            fallback: "./Categories/kids.jpg.jpeg",
            alt: "Rose Pink Kasavu Pattu Pavada — Pattupaavada"
          },
          {
            id: "emerald-checks-kasavu-pattu-pavada",
            title: "Emerald Checks Kasavu Pattu Pavada",
            name: "Emerald Checks Kasavu Pattu Pavada",
            sub: "Pattupaavada",
            price: 29,
            fabric: "Kasavu Cotton with Checks",
            fit: "Free Size",
            sizes: ["Free Size"],
            copy: "A check-woven kasavu pattu pavada for little ones — a crisp emerald check pattern over soft cotton, with an elasticated comfort waist.",
            image: "./Products/Kids/Pattupavada/pattupavada3to6/pattupavada3to6 (3).jpeg",
            fallback: "./Categories/kids.jpg.jpeg",
            alt: "Emerald Checks Kasavu Pattu Pavada — Pattupaavada"
          },
          {
            id: "emerald-motif-kasavu-pattu-pavada",
            title: "Emerald Motif Kasavu Pattu Pavada",
            name: "Emerald Motif Kasavu Pattu Pavada",
            sub: "Pattupaavada",
            price: 29,
            fabric: "Kasavu Cotton with Motif",
            fit: "Free Size",
            sizes: ["Free Size"],
            copy: "A motif-woven kasavu pattu pavada for little ones — traditional emerald motifs over soft cotton, with an elasticated comfort waist.",
            image: "./Products/Kids/Pattupavada/pattupavada3to6/pattupavada3to6 (4).jpeg",
            fallback: "./Categories/kids.jpg.jpeg",
            alt: "Emerald Motif Kasavu Pattu Pavada — Pattupaavada"
          },
          {
            id: "sky-blue-kasavu-pattu-pavada",
            title: "Sky Blue Kasavu Pattu Pavada",
            name: "Sky Blue Kasavu Pattu Pavada",
            sub: "Pattupaavada",
            price: 29,
            fabric: "Kasavu Cotton",
            fit: "Free Size",
            sizes: ["Free Size"],
            copy: "A traditional kasavu pattu pavada cut for little ones — soft cotton weave, an elasticated comfort waist and a gracefully flared skirt.",
            image: "./Products/Kids/Pattupavada/pattupavada2to3/pattupavada2to3 (1).jpeg",
            fallback: "./Categories/kids.jpg.jpeg",
            alt: "Sky Blue Kasavu Pattu Pavada — Pattupaavada"
          },
          {
            id: "coral-kasavu-pattu-pavada",
            title: "Coral Kasavu Pattu Pavada",
            name: "Coral Kasavu Pattu Pavada",
            sub: "Pattupaavada",
            price: 29,
            fabric: "Kasavu Cotton",
            fit: "Free Size",
            sizes: ["Free Size"],
            copy: "A traditional kasavu pattu pavada cut for little ones — soft cotton weave, an elasticated comfort waist and a gracefully flared skirt.",
            image: "./Products/Kids/Pattupavada/pattupavada2to3/pattupavada2to3 (2).jpeg",
            fallback: "./Categories/kids.jpg.jpeg",
            alt: "Coral Kasavu Pattu Pavada — Pattupaavada"
          },
          {
            id: "aqua-brocade-pattu-pavada",
            title: "Aqua Brocade Pattu Pavada",
            name: "Aqua Brocade Pattu Pavada",
            sub: "Pattupaavada",
            price: 29,
            fabric: "Kasavu Cotton with Brocade",
            fit: "Free Size",
            sizes: ["Free Size"],
            copy: "A festive brocade-accented pattu pavada for little ones — rich woven detailing over soft cotton, with an elasticated comfort waist.",
            image: "./Products/Kids/Pattupavada/pattupavada2to3/pattupavada2to3 (3).jpeg",
            fallback: "./Categories/kids.jpg.jpeg",
            alt: "Aqua Brocade Pattu Pavada — Pattupaavada"
          },
          {
            id: "royal-blue-border-pattu-pavada",
            title: "Royal Blue Border Pattu Pavada",
            name: "Royal Blue Border Pattu Pavada",
            sub: "Pattupaavada",
            price: 29,
            fabric: "Kasavu Cotton with Border",
            fit: "Free Size",
            sizes: ["Free Size"],
            copy: "A border-trimmed kasavu pattu pavada for little ones — a contrast woven border over soft cotton, with an elasticated comfort waist.",
            image: "./Products/Kids/Pattupavada/pattupavada2to3/pattupavada2to3 (4).jpeg",
            fallback: "./Categories/kids.jpg.jpeg",
            alt: "Royal Blue Border Pattu Pavada — Pattupaavada"
          },
          {
            id: "colour-splash-kids-frock",
            title: "Colour Splash Kids Frock",
            name: "Colour Splash Kids Frock",
            sub: "Frocks",
            price: 25,
            fabric: "Premium Soft Fabric",
            fit: "Free Size",
            sizes: ["Free Size"],
            copy: "A playful, comfortable kids frock finished with a soft lining — exact design details to be confirmed.",
            image: "./Products/Kids/Frocks/kidsfrocks (1).jpeg",
            fallback: "./Categories/kids.jpg.jpeg",
            alt: "Colour Splash Kids Frock — Frocks"
          },
          {
            id: "blush-stripe-kids-frock",
            title: "Blush Stripe Kids Frock",
            name: "Blush Stripe Kids Frock",
            sub: "Frocks",
            price: 25,
            fabric: "Premium Soft Fabric",
            fit: "Free Size",
            sizes: ["Free Size"],
            copy: "A playful, comfortable kids frock finished with a soft lining — exact design details to be confirmed.",
            image: "./Products/Kids/Frocks/kidsfrocks (2).jpeg",
            fallback: "./Categories/kids.jpg.jpeg",
            alt: "Blush Stripe Kids Frock — Frocks"
          },
          {
            id: "terracotta-stripe-kids-frock",
            title: "Terracotta Stripe Kids Frock",
            name: "Terracotta Stripe Kids Frock",
            sub: "Frocks",
            price: 25,
            fabric: "Premium Soft Fabric",
            fit: "Free Size",
            sizes: ["Free Size"],
            copy: "A playful, comfortable kids frock finished with a soft lining — exact design details to be confirmed.",
            image: "./Products/Kids/Frocks/kidsfrocks (3).jpeg",
            fallback: "./Categories/kids.jpg.jpeg",
            alt: "Terracotta Stripe Kids Frock — Frocks"
          },
          {
            id: "emerald-ikat-kids-frock",
            title: "Emerald Ikat Kids Frock",
            name: "Emerald Ikat Kids Frock",
            sub: "Frocks",
            price: 25,
            fabric: "Premium Soft Fabric",
            fit: "Free Size",
            sizes: ["Free Size"],
            copy: "A playful, comfortable kids frock finished with a soft lining — exact design details to be confirmed.",
            image: "./Products/Kids/Frocks/kidsfrocks (4).jpeg",
            fallback: "./Categories/kids.jpg.jpeg",
            alt: "Emerald Ikat Kids Frock — Frocks"
          }
        ]
      },
      /* ---------------- KAFTAN ---------------- */
      {
        key: "kaftan",
        name: "Kaftan",
        crumb: "KAFTAN",
        subtitle: "Grace in every drape.",
        eyebrow: "KAFTAN",
        viewAll: "collections.html?cat=KAFTAN",
        thumb: "./Categories/kaftan.jpg.jpeg",
        thumbFallback: "./Categories/kaftan.jpg.jpeg",
        subs: [
          "Kaftan Tops",
          "Kaftan Cordset",
          "Maternity Kaftan",
          "Kaftan Shirt"
        ],
        looks: [
          {
            id: "taupe-leaf-print-kaftan",
            title: "TAUPE LEAF PRINT KAFTAN",
            name: "TAUPE LEAF PRINT KAFTAN",
            sub: "Kaftan Tops",
            price: 30,
            fabric: "",
            fit: "Free Size",
            sizes: ["Free Size"],
            copy: "Kaftan Tops – Comfortable and elegantly cut free-size kaftans.",
            image: "./Products/Kaftan/Kaftan Tops/kaftantops (1).jpeg",
            fallback: "./Categories/kaftan.jpg.jpeg",
            alt: "TAUPE LEAF PRINT KAFTAN — Kaftan Tops"
          },
          {
            id: "teal-check-print-kaftan",
            title: "TEAL CHECK PRINT KAFTAN",
            name: "TEAL CHECK PRINT KAFTAN",
            sub: "Kaftan Tops",
            price: 30,
            fabric: "",
            fit: "Free Size",
            sizes: ["Free Size"],
            copy: "Kaftan Tops – Comfortable and elegantly cut free-size kaftans.",
            image: "./Products/Kaftan/Kaftan Tops/kaftantops (2).jpeg",
            fallback: "./Categories/kaftan.jpg.jpeg",
            alt: "TEAL CHECK PRINT KAFTAN — Kaftan Tops"
          },
          {
            id: "pastel-geometric-print-kaftan",
            title: "PASTEL GEOMETRIC PRINT KAFTAN",
            name: "PASTEL GEOMETRIC PRINT KAFTAN",
            sub: "Kaftan Tops",
            price: 30,
            fabric: "",
            fit: "Free Size",
            sizes: ["Free Size"],
            copy: "Kaftan Tops – Comfortable and elegantly cut free-size kaftans.",
            image: "./Products/Kaftan/Kaftan Tops/kaftantops (3).jpeg",
            fallback: "./Categories/kaftan.jpg.jpeg",
            alt: "PASTEL GEOMETRIC PRINT KAFTAN — Kaftan Tops"
          },
          {
            id: "multicolour-floral-paisley-kaftan",
            title: "MULTICOLOUR FLORAL PAISLEY KAFTAN",
            name: "MULTICOLOUR FLORAL PAISLEY KAFTAN",
            sub: "Kaftan Tops",
            price: 30,
            fabric: "",
            fit: "Free Size",
            sizes: ["Free Size"],
            copy: "Kaftan Tops – Comfortable and elegantly cut free-size kaftans.",
            image: "./Products/Kaftan/Kaftan Tops/kaftantops (4).jpeg",
            fallback: "./Categories/kaftan.jpg.jpeg",
            alt: "MULTICOLOUR FLORAL PAISLEY KAFTAN — Kaftan Tops"
          },
          {
            id: "black-orange-striped-kaftan",
            title: "BLACK & ORANGE STRIPED KAFTAN",
            name: "BLACK & ORANGE STRIPED KAFTAN",
            sub: "Kaftan Tops",
            price: 30,
            fabric: "",
            fit: "Free Size",
            sizes: ["Free Size"],
            copy: "Kaftan Tops – Comfortable and elegantly cut free-size kaftans.",
            image: "./Products/Kaftan/Kaftan Tops/kaftantops (5).jpeg",
            fallback: "./Categories/kaftan.jpg.jpeg",
            alt: "BLACK & ORANGE STRIPED KAFTAN — Kaftan Tops"
          },
          {
            id: "off-white-linen-kaftan",
            title: "Off-White Linen Kaftan",
            name: "Off-White Linen Kaftan",
            sub: "Kaftan Tops",
            price: 65,
            fabric: "Linen",
            fit: "Free Size",
            sizes: ["Free Size"],
            copy: "Kaftan Tops – Breechy off-white linen free-size kaftan with an elegant, airy drape.",
            image: "./Products/Kaftan/Kaftan Tops/kaftantops (16).jpeg",
            fallback: "./Categories/kaftan.jpg.jpeg",
            alt: "Off-White Linen Kaftan — Kaftan Tops"
          },
          {
            id: "mint-satin-kaftan",
            title: "Mint Satin Kaftan",
            name: "Mint Satin Kaftan",
            sub: "Kaftan Tops",
            price: 40,
            fabric: "Satin",
            fit: "Free Size",
            sizes: ["Free Size"],
            copy: "Kaftan Tops – Glossy mint satin free-size kaftan with a fluid, elegant fall.",
            image: "./Products/Kaftan/Kaftan Tops/kaftantops (17).jpeg",
            fallback: "./Categories/kaftan.jpg.jpeg",
            alt: "Mint Satin Kaftan — Kaftan Tops"
          },
          {
            id: "lilac-satin-kaftan",
            title: "Lilac Satin Kaftan",
            name: "Lilac Satin Kaftan",
            sub: "Kaftan Tops",
            price: 40,
            fabric: "Satin",
            fit: "Free Size",
            sizes: ["Free Size"],
            copy: "Kaftan Tops – Glossy lilac satin free-size kaftan with a fluid, elegant fall.",
            image: "./Products/Kaftan/Kaftan Tops/kaftantops (18).jpeg",
            fallback: "./Categories/kaftan.jpg.jpeg",
            alt: "Lilac Satin Kaftan — Kaftan Tops"
          },
          {
            id: "pink-satin-kaftan",
            title: "Pink Satin Kaftan",
            name: "Pink Satin Kaftan",
            sub: "Kaftan Tops",
            price: 40,
            fabric: "Satin",
            fit: "Free Size",
            sizes: ["Free Size"],
            copy: "Kaftan Tops – Glossy pink satin free-size kaftan with a fluid, elegant fall.",
            image: "./Products/Kaftan/Kaftan Tops/kaftantops (19).jpeg",
            fallback: "./Categories/kaftan.jpg.jpeg",
            alt: "Pink Satin Kaftan — Kaftan Tops"
          },
          {
            id: "ivory-zebra-kaftan-cordset",
            title: "Ivory Zebra Kaftan Cordset",
            name: "Ivory Zebra Kaftan Cordset",
            sub: "Kaftan Cordset",
            price: 35,
            fabric: "Rayon Cotton",
            fit: "Free Size",
            sizes: ["Free Size"],
            copy: "Feeding-friendly rayon cotton kaftan set with invisible zipper and elastic waist comfort.",
            image: "./Products/Kaftan/Kaftan Cordset/kaftancordset (1).jpg",
            fallback: "./Categories/kaftan.jpg.jpeg",
            alt: "Ivory Zebra Kaftan Cordset — Kaftan Cordset"
          },
          {
            id: "lagoon-palm-kaftan-cordset",
            title: "Lagoon Palm Kaftan Cordset",
            name: "Lagoon Palm Kaftan Cordset",
            sub: "Kaftan Cordset",
            price: 35,
            fabric: "Rayon Cotton",
            fit: "Free Size",
            sizes: ["Free Size"],
            copy: "Feeding-friendly rayon cotton kaftan set with invisible zipper and elastic waist comfort.",
            image: "./Products/Kaftan/Kaftan Cordset/kaftancordset (2).jpg",
            fallback: "./Categories/kaftan.jpg.jpeg",
            alt: "Lagoon Palm Kaftan Cordset — Kaftan Cordset"
          },
          {
            id: "azure-diamond-kaftan-cordset",
            title: "Azure Diamond Kaftan Cordset",
            name: "Azure Diamond Kaftan Cordset",
            sub: "Kaftan Cordset",
            price: 35,
            fabric: "Rayon Cotton",
            fit: "Free Size",
            sizes: ["Free Size"],
            copy: "Feeding-friendly rayon cotton kaftan set with invisible zipper and elastic waist comfort.",
            image: "./Products/Kaftan/Kaftan Cordset/kaftancordset (3).jpg",
            fallback: "./Categories/kaftan.jpg.jpeg",
            alt: "Azure Diamond Kaftan Cordset — Kaftan Cordset"
          },
          {
            id: "scarlet-leaf-kaftan-cordset",
            title: "Scarlet Leaf Kaftan Cordset",
            name: "Scarlet Leaf Kaftan Cordset",
            sub: "Kaftan Cordset",
            price: 35,
            fabric: "Rayon Cotton",
            fit: "Free Size",
            sizes: ["Free Size"],
            copy: "Feeding-friendly rayon cotton kaftan set with invisible zipper and elastic waist comfort.",
            image: "./Products/Kaftan/Kaftan Cordset/kaftancordset (4).jpg",
            fallback: "./Categories/kaftan.jpg.jpeg",
            alt: "Scarlet Leaf Kaftan Cordset — Kaftan Cordset"
          },
          {
            id: "golden-cherry-kaftan-cordset",
            title: "Golden Cherry Kaftan Cordset",
            name: "Golden Cherry Kaftan Cordset",
            sub: "Kaftan Cordset",
            price: 35,
            fabric: "Rayon Cotton",
            fit: "Free Size",
            sizes: ["Free Size"],
            copy: "Feeding-friendly rayon cotton kaftan set with invisible zipper and elastic waist comfort.",
            image: "./Products/Kaftan/Kaftan Cordset/kaftancordset (5).jpg",
            fallback: "./Categories/kaftan.jpg.jpeg",
            alt: "Golden Cherry Kaftan Cordset — Kaftan Cordset"
          },
          {
            id: "rosewood-bloom-kaftan-cordset",
            title: "Rosewood Bloom Kaftan Cordset",
            name: "Rosewood Bloom Kaftan Cordset",
            sub: "Kaftan Cordset",
            price: 35,
            fabric: "Rayon Cotton",
            fit: "Free Size",
            sizes: ["Free Size"],
            copy: "Feeding-friendly rayon cotton kaftan set with invisible zipper and elastic waist comfort.",
            image: "./Products/Kaftan/Kaftan Cordset/kaftancordset (6).jpg",
            fallback: "./Categories/kaftan.jpg.jpeg",
            alt: "Rosewood Bloom Kaftan Cordset — Kaftan Cordset"
          },
          {
            id: "amber-lily-kaftan-cordset",
            title: "Amber Lily Kaftan Cordset",
            name: "Amber Lily Kaftan Cordset",
            sub: "Kaftan Cordset",
            price: 35,
            fabric: "Rayon Cotton",
            fit: "Free Size",
            sizes: ["Free Size"],
            copy: "Feeding-friendly rayon cotton kaftan set with invisible zipper and elastic waist comfort.",
            image: "./Products/Kaftan/Kaftan Cordset/kaftancordset (7).jpg",
            fallback: "./Categories/kaftan.jpg.jpeg",
            alt: "Amber Lily Kaftan Cordset — Kaftan Cordset"
          },
          {
            id: "violet-bloom",
            title: "Violet Bloom",
            name: "Violet Bloom",
            sub: "Maternity Kaftan",
            price: 25,
            fabric: "Rayon Cotton",
            fit: "Free Size",
            sizes: ["Free Size"],
            copy: "Maternity Kaftan – Comfortable and elegant loungewear.",
            image: "./Products/Kaftan/Kaftan Nighties/kaftannighties (1).jpeg",
            fallback: "./Categories/kaftan.jpg.jpeg",
            alt: "Violet Bloom — Maternity Kaftan"
          },
          {
            id: "lavender-mist",
            title: "Lavender Mist",
            name: "Lavender Mist",
            sub: "Maternity Kaftan",
            price: 25,
            fabric: "Rayon Cotton",
            fit: "Free Size",
            sizes: ["Free Size"],
            copy: "Maternity Kaftan – Comfortable and elegant loungewear.",
            image: "./Products/Kaftan/Kaftan Nighties/kaftannighties (2).jpeg",
            fallback: "./Categories/kaftan.jpg.jpeg",
            alt: "Lavender Mist — Maternity Kaftan"
          },
          {
            id: "marigold-garden",
            title: "Marigold Garden",
            name: "Marigold Garden",
            sub: "Maternity Kaftan",
            price: 25,
            fabric: "Rayon Cotton",
            fit: "Free Size",
            sizes: ["Free Size"],
            copy: "Maternity Kaftan – Comfortable and elegant loungewear.",
            image: "./Products/Kaftan/Kaftan Nighties/kaftannighties (3).jpeg",
            fallback: "./Categories/kaftan.jpg.jpeg",
            alt: "Marigold Garden — Maternity Kaftan"
          },
          {
            id: "sage-meadow",
            title: "Sage Meadow",
            name: "Sage Meadow",
            sub: "Maternity Kaftan",
            price: 25,
            fabric: "Rayon Cotton",
            fit: "Free Size",
            sizes: ["Free Size"],
            copy: "Maternity Kaftan – Comfortable and elegant loungewear.",
            image: "./Products/Kaftan/Kaftan Nighties/kaftannighties (4).jpeg",
            fallback: "./Categories/kaftan.jpg.jpeg",
            alt: "Sage Meadow — Maternity Kaftan"
          },
          {
            id: "peach-petal",
            title: "Peach Petal",
            name: "Peach Petal",
            sub: "Maternity Kaftan",
            price: 25,
            fabric: "Rayon Cotton",
            fit: "Free Size",
            sizes: ["Free Size"],
            copy: "Maternity Kaftan – Comfortable and elegant loungewear.",
            image: "./Products/Kaftan/Kaftan Nighties/kaftannighties (5).jpeg",
            fallback: "./Categories/kaftan.jpg.jpeg",
            alt: "Peach Petal — Maternity Kaftan"
          },
          {
            id: "periwinkle-bloom",
            title: "Periwinkle Bloom",
            name: "Periwinkle Bloom",
            sub: "Maternity Kaftan",
            price: 25,
            fabric: "Rayon Cotton",
            fit: "Free Size",
            sizes: ["Free Size"],
            copy: "Maternity Kaftan – Comfortable and elegant loungewear.",
            image: "./Products/Kaftan/Kaftan Nighties/kaftannighties (6).jpeg",
            fallback: "./Categories/kaftan.jpg.jpeg",
            alt: "Periwinkle Bloom — Maternity Kaftan"
          },
          {
            id: "midnight-coral",
            title: "Midnight Coral",
            name: "Midnight Coral",
            sub: "Maternity Kaftan",
            price: 25,
            fabric: "Rayon Cotton",
            fit: "Free Size",
            sizes: ["Free Size"],
            copy: "Maternity Kaftan – Comfortable and elegant loungewear.",
            image: "./Products/Kaftan/Kaftan Nighties/kaftannighties (7).jpeg",
            fallback: "./Categories/kaftan.jpg.jpeg",
            alt: "Midnight Coral — Maternity Kaftan"
          },
          {
            id: "blush-blossom",
            title: "Blush Blossom",
            name: "Blush Blossom",
            sub: "Maternity Kaftan",
            price: 25,
            fabric: "Rayon Cotton",
            fit: "Free Size",
            sizes: ["Free Size"],
            copy: "Maternity Kaftan – Comfortable and elegant loungewear.",
            image: "./Products/Kaftan/Kaftan Nighties/kaftannighties (8).jpeg",
            fallback: "./Categories/kaftan.jpg.jpeg",
            alt: "Blush Blossom — Maternity Kaftan"
          },
          {
            id: "violet-tulip-check",
            title: "Violet Tulip Check",
            name: "Violet Tulip Check",
            sub: "Kaftan Shirt",
            price: 30,
            fabric: "Cotton Material",
            fit: "Free Size · 3XL",
            sizes: ["Free Size"],
            copy: "Shirt Kaftan – Breezy black & white gingham cotton with violet tulip embroidery on a collared shirt silhouette.",
            image: "./Products/Kaftan/Kaftan Shirts/kaftanshirts (1).jpeg",
            fallback: "./Categories/kaftan.jpg.jpeg",
            alt: "Violet Tulip Check — Kaftan Shirt"
          },
          {
            id: "rose-tulip-check",
            title: "Rose Tulip Check",
            name: "Rose Tulip Check",
            sub: "Kaftan Shirt",
            price: 30,
            fabric: "Cotton Material",
            fit: "Free Size · 3XL",
            sizes: ["Free Size"],
            copy: "Shirt Kaftan – Breezy black & white gingham cotton with rose tulip embroidery on a collared shirt silhouette.",
            image: "./Products/Kaftan/Kaftan Shirts/kaftanshirts (2).jpeg",
            fallback: "./Categories/kaftan.jpg.jpeg",
            alt: "Rose Tulip Check — Kaftan Shirt"
          },
          {
            id: "emerald-tulip-check",
            title: "Emerald Tulip Check",
            name: "Emerald Tulip Check",
            sub: "Kaftan Shirt",
            price: 30,
            fabric: "Cotton Material",
            fit: "Free Size · 3XL",
            sizes: ["Free Size"],
            copy: "Shirt Kaftan – Breezy black & white gingham cotton with emerald tulip embroidery on a collared shirt silhouette.",
            image: "./Products/Kaftan/Kaftan Shirts/kaftanshirts (3).jpeg",
            fallback: "./Categories/kaftan.jpg.jpeg",
            alt: "Emerald Tulip Check — Kaftan Shirt"
          },
          {
            id: "amber-tulip-check",
            title: "Amber Tulip Check",
            name: "Amber Tulip Check",
            sub: "Kaftan Shirt",
            price: 30,
            fabric: "Cotton Material",
            fit: "Free Size · 3XL",
            sizes: ["Free Size"],
            copy: "Shirt Kaftan – Breezy black & white gingham cotton with amber tulip embroidery on a collared shirt silhouette.",
            image: "./Products/Kaftan/Kaftan Shirts/kaftanshirts (4).jpeg",
            fallback: "./Categories/kaftan.jpg.jpeg",
            alt: "Amber Tulip Check — Kaftan Shirt"
          }
        ]
      },
      /* ---------------- MATERNITY COLLECTIONS ---------------- */
      {
        key: "maternity",
        name: "Maternity Collections",
        crumb: "MATERNITY",
        subtitle: "Comfort meets elegance.",
        eyebrow: "MATERNITY COLLECTIONS",
        viewAll: "collections.html?cat=MATERNITY",
        thumb: "./assets/hero/maternityhero1.jpg",
        thumbFallback: "./assets/hero/maternityhero1.jpg",
        subs: [
          "Maternity Anarkali",
          "Maxi Dress",
          "Aura Cross Cut Cordset",
          "Zipless Feeding Gown"
        ],
        looks: [
          {
            id: "golden-rose-anarkali-nighty",
            title: "Golden Rose Anarkali Nighty",
            name: "Golden Rose Anarkali Nighty",
            sub: "Maternity Anarkali",
            price: 25,
            fabric: "Rayon Cotton",
            fit: "Free Size",
            sizes: ["Free Size"],
            copy: "Maternity Anarkali – Elegant maternity and comfort wear.",
            image: "./Products/Maternity/Anarkali Nighties/anarkalinighties (3).jpeg",
            fallback: "./assets/hero/maternityhero1.jpg",
            alt: "Golden Rose Anarkali Nighty — Maternity Anarkali"
          },
          {
            id: "lime-green-floral-anarkali-nighty",
            title: "Lime Green Floral Anarkali Nighty",
            name: "Lime Green Floral Anarkali Nighty",
            sub: "Maternity Anarkali",
            price: 25,
            fabric: "Rayon Cotton",
            fit: "Free Size",
            sizes: ["Free Size"],
            copy: "Maternity Anarkali – Elegant maternity and comfort wear.",
            image: "./Products/Maternity/Anarkali Nighties/anarkalinighties (8).jpeg",
            fallback: "./assets/hero/maternityhero1.jpg",
            alt: "Lime Green Floral Anarkali Nighty — Maternity Anarkali"
          },
          {
            id: "orange-blossom-anarkali-nighty",
            title: "Orange Blossom Anarkali Nighty",
            name: "Orange Blossom Anarkali Nighty",
            sub: "Maternity Anarkali",
            price: 25,
            fabric: "Rayon Cotton",
            fit: "Free Size",
            sizes: ["Free Size"],
            copy: "Maternity Anarkali – Elegant maternity and comfort wear.",
            image: "./Products/Maternity/Anarkali Nighties/anarkalinighties (1).jpeg",
            fallback: "./assets/hero/maternityhero1.jpg",
            alt: "Orange Blossom Anarkali Nighty — Maternity Anarkali"
          },
          {
            id: "mocha-floral-anarkali-nighty",
            title: "Mocha Floral Anarkali Nighty",
            name: "Mocha Floral Anarkali Nighty",
            sub: "Maternity Anarkali",
            price: 25,
            fabric: "Rayon Cotton",
            fit: "Free Size",
            sizes: ["Free Size"],
            copy: "Maternity Anarkali – Elegant maternity and comfort wear.",
            image: "./Products/Maternity/Anarkali Nighties/anarkalinighties (5).jpeg",
            fallback: "./assets/hero/maternityhero1.jpg",
            alt: "Mocha Floral Anarkali Nighty — Maternity Anarkali"
          },
          {
            id: "monochrome-bloom-anarkali-nighty",
            title: "Monochrome Bloom Anarkali Nighty",
            name: "Monochrome Bloom Anarkali Nighty",
            sub: "Maternity Anarkali",
            price: 25,
            fabric: "Rayon Cotton",
            fit: "Free Size",
            sizes: ["Free Size"],
            copy: "Maternity Anarkali – Elegant maternity and comfort wear.",
            image: "./Products/Maternity/Anarkali Nighties/anarkalinighties (4).jpeg",
            fallback: "./assets/hero/maternityhero1.jpg",
            alt: "Monochrome Bloom Anarkali Nighty — Maternity Anarkali"
          },
          {
            id: "blue-ikat-anarkali-nighty",
            title: "Blue Ikat Anarkali Nighty",
            name: "Blue Ikat Anarkali Nighty",
            sub: "Maternity Anarkali",
            price: 25,
            fabric: "Rayon Cotton",
            fit: "Free Size",
            sizes: ["Free Size"],
            copy: "Maternity Anarkali – Elegant maternity and comfort wear.",
            image: "./Products/Maternity/Anarkali Nighties/anarkalinighties (6).jpeg",
            fallback: "./assets/hero/maternityhero1.jpg",
            alt: "Blue Ikat Anarkali Nighty — Maternity Anarkali"
          },
          {
            id: "crimson-bloom-anarkali-nighty",
            title: "Crimson Bloom Anarkali Nighty",
            name: "Crimson Bloom Anarkali Nighty",
            sub: "Maternity Anarkali",
            price: 25,
            fabric: "Rayon Cotton",
            fit: "Free Size",
            sizes: ["Free Size"],
            copy: "Maternity Anarkali – Elegant maternity and comfort wear.",
            image: "./Products/Maternity/Anarkali Nighties/anarkalinighties (7).jpeg",
            fallback: "./assets/hero/maternityhero1.jpg",
            alt: "Crimson Bloom Anarkali Nighty — Maternity Anarkali"
          },
          {
            id: "golden-mosaic-maxi-dress",
            title: "Golden Mosaic Maxi Dress",
            name: "Golden Mosaic Maxi Dress",
            sub: "Maxi Dress",
            price: 30,
            fabric: "Rayon Cotton",
            fit: "Free Size",
            sizes: ["Free Size"],
            copy: "Maxi Dress – Yellow and blue geometric mosaic print on soft rayon cotton.",
            image: "./Products/Maternity/Maxi Dress/maxidress (1).jpeg",
            fallback: "./assets/hero/maternityhero1.jpg",
            alt: "Golden Mosaic Maxi Dress — Maxi Dress"
          },
          {
            id: "aqua-leaf-maxi-dress",
            title: "Aqua Leaf Maxi Dress",
            name: "Aqua Leaf Maxi Dress",
            sub: "Maxi Dress",
            price: 30,
            fabric: "Rayon Cotton",
            fit: "Free Size",
            sizes: ["Free Size"],
            copy: "Maxi Dress – Teal and blue aqua leaf pattern on soft rayon cotton.",
            image: "./Products/Maternity/Maxi Dress/maxidress (2).jpeg",
            fallback: "./assets/hero/maternityhero1.jpg",
            alt: "Aqua Leaf Maxi Dress — Maxi Dress"
          },
          {
            id: "olive-bloom-maxi-dress",
            title: "Olive Bloom Maxi Dress",
            name: "Olive Bloom Maxi Dress",
            sub: "Maxi Dress",
            price: 30,
            fabric: "Rayon Cotton",
            fit: "Free Size",
            sizes: ["Free Size"],
            copy: "Maxi Dress – Green and white vintage medallion pattern on soft rayon cotton.",
            image: "./Products/Maternity/Maxi Dress/maxidress (3).jpeg",
            fallback: "./assets/hero/maternityhero1.jpg",
            alt: "Olive Bloom Maxi Dress — Maxi Dress"
          },
          {
            id: "ruby-palm-maxi-dress",
            title: "Ruby Palm Maxi Dress",
            name: "Ruby Palm Maxi Dress",
            sub: "Maxi Dress",
            price: 30,
            fabric: "Rayon Cotton",
            fit: "Free Size",
            sizes: ["Free Size"],
            copy: "Maxi Dress – Ruby berry-pink palm-frond print with patterned collar panel on soft rayon cotton.",
            image: "./Products/Maternity/Maxi Dress/maxidress (4).jpeg",
            fallback: "./assets/hero/maternityhero1.jpg",
            alt: "Ruby Palm Maxi Dress — Maxi Dress"
          },
          {
            id: "red-fern-maxi-dress",
            title: "Red Fern Maxi Dress",
            name: "Red Fern Maxi Dress",
            sub: "Maxi Dress",
            price: 30,
            fabric: "Rayon Cotton",
            fit: "Free Size",
            sizes: ["Free Size"],
            copy: "Maxi Dress – Red fern-leaf print on soft rayon cotton.",
            image: "./Products/Maternity/Maxi Dress/maxidress (9).jpeg",
            fallback: "./assets/hero/maternityhero1.jpg",
            alt: "Red Fern Maxi Dress — Maxi Dress"
          },
          {
            id: "lavender-mosaic-maxi-dress",
            title: "Lavender Mosaic Maxi Dress",
            name: "Lavender Mosaic Maxi Dress",
            sub: "Maxi Dress",
            price: 30,
            fabric: "Rayon Cotton",
            fit: "Free Size",
            sizes: ["Free Size"],
            copy: "Maxi Dress – Magenta and maroon floral mosaic pattern on soft rayon cotton.",
            image: "./Products/Maternity/Maxi Dress/maxidress (8).jpeg",
            fallback: "./assets/hero/maternityhero1.jpg",
            alt: "Lavender Mosaic Maxi Dress — Maxi Dress"
          },
          {
            id: "pink-wave-maxi-dress",
            title: "Pink wave Maxi Dress",
            name: "Pink wave Maxi Dress",
            sub: "Maxi Dress",
            price: 30,
            fabric: "Rayon Cotton",
            fit: "Free Size",
            sizes: ["Free Size"],
            copy: "Maxi Dress – Pastel abstract face and wave pattern on soft rayon cotton.",
            image: "./Products/Maternity/Maxi Dress/maxidress (7).jpeg",
            fallback: "./assets/hero/maternityhero1.jpg",
            alt: "Pink wave Maxi Dress — Maxi Dress"
          },
          {
            id: "olive-damasak-maxi-dress",
            title: "Olive damasak Maxi Dress",
            name: "Olive damasak Maxi Dress",
            sub: "Maxi Dress",
            price: 30,
            fabric: "Rayon Cotton",
            fit: "Free Size",
            sizes: ["Free Size"],
            copy: "Maxi Dress – Light blue and beige abstract pattern on soft rayon cotton.",
            image: "./Products/Maternity/Maxi Dress/maxidress (6).jpeg",
            fallback: "./assets/hero/maternityhero1.jpg",
            alt: "Olive damasak Maxi Dress — Maxi Dress"
          },
          {
            id: "pastel-swirl-maxi-dress",
            title: "Pastel Swirl Maxi Dress",
            name: "Pastel Swirl Maxi Dress",
            sub: "Maxi Dress",
            price: 30,
            fabric: "Rayon Cotton",
            fit: "Free Size",
            sizes: ["Free Size"],
            copy: "Maxi Dress – Soft lavender and purple swirl pattern on soft rayon cotton.",
            image: "./Products/Maternity/Maxi Dress/maxidress (5).jpeg",
            fallback: "./assets/hero/maternityhero1.jpg",
            alt: "Pastel Swirl Maxi Dress — Maxi Dress"
          },
          {
            id: "teal-floral-aura-co-ord-set",
            title: "Teal Floral Aura Co-ord Set",
            name: "Teal Floral Aura Co-ord Set",
            sub: "Aura Cross Cut Cordset",
            price: 35,
            fabric: "Rayon Cotton",
            fit: "Free Size",
            sizes: ["Free Size"],
            copy: "Aura Cross Cut Cord Sets – Elegant and comfortable two-piece sets.",
            image: "./Products/Maternity/Aura Cut Cordset/auracutcordset (1).jpeg",
            fallback: "./assets/hero/maternityhero1.jpg",
            alt: "Teal Floral Aura Co-ord Set — Aura Cross Cut Cordset"
          },
          {
            id: "pistachio-daisy-aura-co-ord-set",
            title: "Pistachio Daisy Aura Co-ord Set",
            name: "Pistachio Daisy Aura Co-ord Set",
            sub: "Aura Cross Cut Cordset",
            price: 35,
            fabric: "Rayon Cotton",
            fit: "Free Size",
            sizes: ["Free Size"],
            copy: "Aura Cross Cut Cord Sets – Elegant and comfortable two-piece sets.",
            image: "./Products/Maternity/Aura Cut Cordset/auracutcordset (2).jpeg",
            fallback: "./assets/hero/maternityhero1.jpg",
            alt: "Pistachio Daisy Aura Co-ord Set — Aura Cross Cut Cordset"
          },
          {
            id: "pink-blossom-aura-co-ord-set",
            title: "Pink Blossom Aura Co-ord Set",
            name: "Pink Blossom Aura Co-ord Set",
            sub: "Aura Cross Cut Cordset",
            price: 35,
            fabric: "Rayon Cotton",
            fit: "Free Size",
            sizes: ["Free Size"],
            copy: "Aura Cross Cut Cord Sets – Elegant and comfortable two-piece sets.",
            image: "./Products/Maternity/Aura Cut Cordset/auracutcordset (3).jpeg",
            fallback: "./assets/hero/maternityhero1.jpg",
            alt: "Pink Blossom Aura Co-ord Set — Aura Cross Cut Cordset"
          },
          {
            id: "pink-diamond-aura-co-ord-set",
            title: "Pink Diamond Aura Co-ord Set",
            name: "Pink Diamond Aura Co-ord Set",
            sub: "Aura Cross Cut Cordset",
            price: 35,
            fabric: "Rayon Cotton",
            fit: "Free Size",
            sizes: ["Free Size"],
            copy: "Aura Cross Cut Cord Sets – Elegant and comfortable two-piece sets.",
            image: "./Products/Maternity/Aura Cut Cordset/auracutcordset (4).jpeg",
            fallback: "./assets/hero/maternityhero1.jpg",
            alt: "Pink Diamond Aura Co-ord Set — Aura Cross Cut Cordset"
          },
          {
            id: "autumn-leaf-aura-co-ord-set",
            title: "Autumn Leaf Aura Co-ord Set",
            name: "Autumn Leaf Aura Co-ord Set",
            sub: "Aura Cross Cut Cordset",
            price: 35,
            fabric: "Rayon Cotton",
            fit: "Free Size",
            sizes: ["Free Size"],
            copy: "Aura Cross Cut Cord Sets – Elegant and comfortable two-piece sets.",
            image: "./Products/Maternity/Aura Cut Cordset/auracutcordset (5).jpeg",
            fallback: "./assets/hero/maternityhero1.jpg",
            alt: "Autumn Leaf Aura Co-ord Set — Aura Cross Cut Cordset"
          },
          {
            id: "leopard-print-aura-co-ord-set",
            title: "Leopard Print Aura Co-ord Set",
            name: "Leopard Print Aura Co-ord Set",
            sub: "Aura Cross Cut Cordset",
            price: 35,
            fabric: "Rayon Cotton",
            fit: "Free Size",
            sizes: ["Free Size"],
            copy: "Aura Cross Cut Cord Sets – Elegant and comfortable two-piece sets.",
            image: "./Products/Maternity/Aura Cut Cordset/auracutcordset (6).jpeg",
            fallback: "./assets/hero/maternityhero1.jpg",
            alt: "Leopard Print Aura Co-ord Set — Aura Cross Cut Cordset"
          },
          {
            id: "vibrant-geometric-aura-co-ord-set",
            title: "Vibrant Geometric Aura Co-ord Set",
            name: "Vibrant Geometric Aura Co-ord Set",
            sub: "Aura Cross Cut Cordset",
            price: 35,
            fabric: "Rayon Cotton",
            fit: "Free Size",
            sizes: ["Free Size"],
            copy: "Aura Cross Cut Cord Sets – Elegant and comfortable two-piece sets.",
            image: "./Products/Maternity/Aura Cut Cordset/auracutcordset (7).jpeg",
            fallback: "./assets/hero/maternityhero1.jpg",
            alt: "Vibrant Geometric Aura Co-ord Set — Aura Cross Cut Cordset"
          },
          {
            id: "navy-blue-diamond-aura-co-ord-set",
            title: "Navy Blue Diamond Aura Co-ord Set",
            name: "Navy Blue Diamond Aura Co-ord Set",
            sub: "Aura Cross Cut Cordset",
            price: 35,
            fabric: "Rayon Cotton",
            fit: "Free Size",
            sizes: ["Free Size"],
            copy: "Aura Cross Cut Cord Sets – Elegant and comfortable two-piece sets.",
            image: "./Products/Maternity/Aura Cut Cordset/auracutcordset (8).jpeg",
            fallback: "./assets/hero/maternityhero1.jpg",
            alt: "Navy Blue Diamond Aura Co-ord Set — Aura Cross Cut Cordset"
          },
          {
            id: "lilac-blossom-aura-co-ord-set",
            title: "Lilac Blossom Aura Co-ord Set",
            name: "Lilac Blossom Aura Co-ord Set",
            sub: "Aura Cross Cut Cordset",
            price: 35,
            fabric: "Rayon Cotton",
            fit: "Free Size",
            sizes: ["Free Size"],
            copy: "Aura Cross Cut Cord Sets – Elegant and comfortable two-piece sets.",
            image: "./Products/Maternity/Aura Cut Cordset/auracutcordset (9).jpeg",
            fallback: "./assets/hero/maternityhero1.jpg",
            alt: "Lilac Blossom Aura Co-ord Set — Aura Cross Cut Cordset"
          },
          {
            id: "beige-bow-maternity-nighty",
            title: "Beige Bow Maternity Nighty",
            name: "Beige Bow Maternity Nighty",
            sub: "Zipless Feeding Gown",
            price: 35,
            fabric: "Soft Stretchable Fabric",
            fit: "M – XXL",
            sizes: ["M","L","XL","XXL"],
            copy: "Stay comfortable in this maternity nighty, made from soft, stretchable fabric with a cotton-like feel. Features a layered front, puff sleeves and a relaxed fit.",
            image: "./Products/Maternity/Zipless Maternity Gown/ziplessmaternity (1).jpeg",
            fallback: "./assets/hero/maternityhero1.jpg",
            alt: "Beige Bow Maternity Nighty — Zipless Feeding Gown"
          },
          {
            id: "blue-bloom-maternity-nighty",
            title: "Blue Bloom Maternity Nighty",
            name: "Blue Bloom Maternity Nighty",
            sub: "Zipless Feeding Gown",
            price: 35,
            fabric: "Soft Stretchable Fabric",
            fit: "M – XXL",
            sizes: ["M","L","XL","XXL"],
            copy: "Stay comfortable in this maternity nighty, made from soft, stretchable fabric with a cotton-like feel. Features a layered front, puff sleeves and a relaxed fit.",
            image: "./Products/Maternity/Zipless Maternity Gown/ziplessmaternity (2).jpeg",
            fallback: "./assets/hero/maternityhero1.jpg",
            alt: "Blue Bloom Maternity Nighty — Zipless Feeding Gown"
          },
          {
            id: "slate-ribbon-maternity-nighty",
            title: "Slate Ribbon Maternity Nighty",
            name: "Slate Ribbon Maternity Nighty",
            sub: "Zipless Feeding Gown",
            price: 35,
            fabric: "Soft Stretchable Fabric",
            fit: "M – XXL",
            sizes: ["M","L","XL","XXL"],
            copy: "Stay comfortable in this maternity nighty, made from soft, stretchable fabric with a cotton-like feel. Features a layered front, puff sleeves and a relaxed fit.",
            image: "./Products/Maternity/Zipless Maternity Gown/ziplessmaternity (3).jpeg",
            fallback: "./assets/hero/maternityhero1.jpg",
            alt: "Slate Ribbon Maternity Nighty — Zipless Feeding Gown"
          },
          {
            id: "grey-bow-maternity-nighty",
            title: "Grey Bow Maternity Nighty",
            name: "Grey Bow Maternity Nighty",
            sub: "Zipless Feeding Gown",
            price: 35,
            fabric: "Soft Stretchable Fabric",
            fit: "M – XXL",
            sizes: ["M","L","XL","XXL"],
            copy: "Stay comfortable in this maternity nighty, made from soft, stretchable fabric with a cotton-like feel. Features a layered front, puff sleeves and a relaxed fit.",
            image: "./Products/Maternity/Zipless Maternity Gown/ziplessmaternity (4).jpeg",
            fallback: "./assets/hero/maternityhero1.jpg",
            alt: "Grey Bow Maternity Nighty — Zipless Feeding Gown"
          },
          {
            id: "pink-floral-maternity-nighty",
            title: "Pink Floral Maternity Nighty",
            name: "Pink Floral Maternity Nighty",
            sub: "Zipless Feeding Gown",
            price: 35,
            fabric: "Soft Stretchable Fabric",
            fit: "M – XXL",
            sizes: ["M","L","XL","XXL"],
            copy: "Stay comfortable in this maternity nighty, made from soft, stretchable fabric with a cotton-like feel. Features a layered front, puff sleeves and a relaxed fit.",
            image: "./Products/Maternity/Zipless Maternity Gown/ziplessmaternity (5).jpeg",
            fallback: "./assets/hero/maternityhero1.jpg",
            alt: "Pink Floral Maternity Nighty — Zipless Feeding Gown"
          },
          {
            id: "charcoal-daisy-maternity-nighty",
            title: "Charcoal Daisy Maternity Nighty",
            name: "Charcoal Daisy Maternity Nighty",
            sub: "Zipless Feeding Gown",
            price: 35,
            fabric: "Soft Stretchable Fabric",
            fit: "M – XXL",
            sizes: ["M","L","XL","XXL"],
            copy: "Stay comfortable in this maternity nighty, made from soft, stretchable fabric with a cotton-like feel. Features a layered front, puff sleeves and a relaxed fit.",
            image: "./Products/Maternity/Zipless Maternity Gown/ziplessmaternity (6).jpeg",
            fallback: "./assets/hero/maternityhero1.jpg",
            alt: "Charcoal Daisy Maternity Nighty — Zipless Feeding Gown"
          },
          {
            id: "rose-tie-dye-maternity-nighty",
            title: "Rose Tie-Dye Maternity Nighty",
            name: "Rose Tie-Dye Maternity Nighty",
            sub: "Zipless Feeding Gown",
            price: 35,
            fabric: "Soft Stretchable Fabric",
            fit: "M – XXL",
            sizes: ["M","L","XL","XXL"],
            copy: "Stay comfortable in this maternity nighty, made from soft, stretchable fabric with a cotton-like feel. Features a layered front, puff sleeves and a relaxed fit.",
            image: "./Products/Maternity/Zipless Maternity Gown/ziplessmaternity (7).jpeg",
            fallback: "./assets/hero/maternityhero1.jpg",
            alt: "Rose Tie-Dye Maternity Nighty — Zipless Feeding Gown"
          },
          {
            id: "black-starburst-maternity-nighty",
            title: "Black Starburst Maternity Nighty",
            name: "Black Starburst Maternity Nighty",
            sub: "Zipless Feeding Gown",
            price: 35,
            fabric: "Soft Stretchable Fabric",
            fit: "M – XXL",
            sizes: ["M","L","XL","XXL"],
            copy: "Stay comfortable in this maternity nighty, made from soft, stretchable fabric with a cotton-like feel. Features a layered front, puff sleeves and a relaxed fit.",
            image: "./Products/Maternity/Zipless Maternity Gown/ziplessmaternity (8).jpeg",
            fallback: "./assets/hero/maternityhero1.jpg",
            alt: "Black Starburst Maternity Nighty — Zipless Feeding Gown"
          },
          {
            id: "plum-star-maternity-nighty",
            title: "Plum Star Maternity Nighty",
            name: "Plum Star Maternity Nighty",
            sub: "Zipless Feeding Gown",
            price: 35,
            fabric: "Soft Stretchable Fabric",
            fit: "M – XXL",
            sizes: ["M","L","XL","XXL"],
            copy: "Stay comfortable in this maternity nighty, made from soft, stretchable fabric with a cotton-like feel. Features a layered front, puff sleeves and a relaxed fit.",
            image: "./Products/Maternity/Zipless Maternity Gown/ziplessmaternity (9).jpeg",
            fallback: "./assets/hero/maternityhero1.jpg",
            alt: "Plum Star Maternity Nighty — Zipless Feeding Gown"
          },
          {
            id: "teal-daisy-maternity-nighty",
            title: "Teal Daisy Maternity Nighty",
            name: "Teal Daisy Maternity Nighty",
            sub: "Zipless Feeding Gown",
            price: 35,
            fabric: "Soft Stretchable Fabric",
            fit: "M – XXL",
            sizes: ["M","L","XL","XXL"],
            copy: "Stay comfortable in this maternity nighty, made from soft, stretchable fabric with a cotton-like feel. Features a layered front, puff sleeves and a relaxed fit.",
            image: "./Products/Maternity/Zipless Maternity Gown/ziplessmaternity (10).jpeg",
            fallback: "./assets/hero/maternityhero1.jpg",
            alt: "Teal Daisy Maternity Nighty — Zipless Feeding Gown"
          }
        ]
      }
    ];

  /* Every sub-category string used in the curated edit → its
     collection key, so live catalogue stock can be slotted into
     the right wardrobe edit by subcategory. */
  const SUB_TO_COLLECTION = new Map();
  COLLECTIONS.forEach((c) => c.looks.forEach((l) => {
    if (!SUB_TO_COLLECTION.has(l.sub)) SUB_TO_COLLECTION.set(l.sub, c.key);
  }));
  const LEGACY_SUB_LABELS = {
    'Kaftan Nighties': 'Maternity Kaftan',
    'Anarkali Nighties': 'Maternity Anarkali',
    'Premium Cordset': 'Premium Short Cordset',
    'Long Sleeve Cordset': 'Premium Long Cordset',
    "Women's Prayer Dresses": 'Adult Prayer Dress',
    'Shimmer Hijabs': 'Shimmer Hijab',
    'Printed Hijabs': 'Printed Hijab',
    'Ribbed Nightwear Sets': 'Pyjama Set',
    'Ribbed Nightwear Set': 'Pyjama Set',
    'Ribbed Nightwear': 'Pyjama Set',
  };
  const canonicalSubLabel = (value) => {
    const label = String(value || '').trim();
    return LEGACY_SUB_LABELS[label] || label;
  };
  /* Map every configured sub (even ones without a curated look yet)
     to its owning wardrobe collection so live catalog stock under
     Shimmer / Printed Hijab slots into the Hijabs edit. */
  COLLECTIONS.forEach((collection) => {
    (collection.subs || []).forEach((sub) => {
      const label = canonicalSubLabel(sub);
      if (label && !SUB_TO_COLLECTION.has(label)) SUB_TO_COLLECTION.set(label, collection.key);
    });
  });

  /* Resolved wardrobe: starts as the curated edit, extended with
     live catalogue stock when the FAEE API answers. */
  let WARDROBE = COLLECTIONS;

  /* fallback only — every curated look carries its real size list */
  const FALLBACK_SIZES = ['S', 'M', 'L', 'XL'];
  const DEFAULT_SIZE = 'M';

  /* ============================================================
     1b · LIVE CATALOGUE (best effort)
     GET /api/products — every active piece, paginated through
     the whole store. Pieces whose subcategory owns stock in a
     wardrobe edit are appended to that edit (deduplicated by
     name). If the backend is down, the curated edit stands alone.
     ============================================================ */
  const CATALOGUE_CACHE_KEY = 'faee_catalogue_cache_v1';

  function readCachedCatalogue() {
    try {
      const cached = JSON.parse(localStorage.getItem(CATALOGUE_CACHE_KEY) || 'null');
      const raw = cached && Array.isArray(cached.catalogue) ? cached.catalogue : cached;
      const list = Array.isArray(raw) ? raw : [];
      if (list.length) {
        return list.filter((p) => p && p.id && p.name && String(p.subcategory || '').trim());
      }
    } catch { /* fall through to the shared link cache */ }
    const shared = window.FAEE_LINK && window.FAEE_LINK.catalogue;
    return Array.isArray(shared)
      ? shared.filter((p) => p && p.id && p.name && String(p.subcategory || '').trim())
      : [];
  }

  function writeCachedCatalogue(catalogue) {
    if (!Array.isArray(catalogue) || !catalogue.length) return;
    try {
      localStorage.setItem(CATALOGUE_CACHE_KEY, JSON.stringify({ savedAt: Date.now(), catalogue }));
    } catch { /* storage full / private mode — optional */ }
  }

  async function loadCatalogue() {
    if (!window.FAEE_API || !window.FAEE_API.api) return readCachedCatalogue();
    try {
      const body = await Promise.race([
        (async () => {
          let page = 1;
          const out = [];
          for (let safety = 0; safety < 10; safety += 1) {
            const { data, meta } = await window.FAEE_API.api.products({ page, limit: 100 });
            out.push(...(Array.isArray(data) ? data : []));
            const pages = Number(meta && meta.pages) || 1;
            if (page >= pages || !data.length) break;
            page += 1;
          }
          return out;
        })(),
        new Promise((_, reject) => setTimeout(() => reject(new Error('catalogue timeout')), 15000))
      ]);
      if (body.length) writeCachedCatalogue(body);
      return body.filter((p) => p && p.id && p.name && String(p.subcategory || '').trim());
    } catch (err) {
      /* curated edit + cached catalogue still render — never break the lookbook */
      return readCachedCatalogue();
    }
  }

  function buildWardrobe(live) {
    const wardrobe = COLLECTIONS.map((c) => ({
      ...c,
      looks: c.looks.map((l) => ({ ...l }))
    }));
    const byKey = new Map(wardrobe.map((c) => [c.key, c]));
    const seen = new Set();
    wardrobe.forEach((c) => c.looks.forEach((l) => seen.add(c.key + '|' + String(l.name).trim().toLowerCase())));

    (live || []).forEach((p) => {
      const sub = canonicalSubLabel(p.subcategory);
      if (!sub || !SUB_TO_COLLECTION.has(sub)) return;
      const key = SUB_TO_COLLECTION.get(sub);
      const nameKey = key + '|' + String(p.name).trim().toLowerCase();
      if (seen.has(nameKey)) return;
      seen.add(nameKey);
      const collection = byKey.get(key);
      collection.looks.push({
        id: 'cat-' + String(p.id),
        title: p.name,
        name: p.name,
        sub: sub,
        price: Number(p.price) || 0,
        fabric: (String(p.description || '').slice(0, 56) || '—'),
        fit: (Array.isArray(p.sizes) && p.sizes.length)
          ? `${p.sizes[0]} – ${p.sizes[p.sizes.length - 1]}`
          : 'Free Size',
        sizes: (Array.isArray(p.sizes) && p.sizes.length) ? p.sizes.slice() : ['Free Size'],
        copy: String(p.description || 'A FAEE piece from the store catalogue.'),
        image: p.image_url || '',
        fallback: collection.thumbFallback,
        alt: String(p.name) + ' — ' + sub
      });
    });
    return wardrobe;
  }

  /* ============================================================
     2 · DOM
     ============================================================ */
  const $ = (id) => document.getElementById(id);

  const dom = {
    collectionList: $('lbCollectionList'),
    collectionTitle: $('lbCollectionTitle'),
    collectionSub: $('lbCollectionSub'),
    viewAll: $('lbViewAll'),
    subBar: $('lbSubBar'),
    bays: $('lbBays'),
    mirrorImg: $('lbMirrorImg'),
    mirrorStage: $('lbMirrorStage'),
    mirrorEmpty: $('lbMirrorEmpty'),
    mirrorNo: $('lbMirrorNo'),
    mirrorCat: $('lbMirrorCat'),
    turntable: $('lbTurntable'),
    turntableRing: $('lbTurntableRing'),
    view360Btn: $('lbView360Btn'),
    cardEyebrow: $('lbCardEyebrow'),
    cardTitle: $('lbCardTitle'),
    cardPrice: $('lbCardPrice'),
    cardFit: $('lbCardFit'),
    card: document.querySelector('.lb-card'),
    cardEmpty: $('lbCardEmpty'),
    sizes: $('lbSizes'),
    add: $('lbAdd'),
    prev: $('lbPrev'),
    next: $('lbNext'),
    counter: $('lbCounter'),
    toast: $('toast'),
    presentation: document.querySelector('.lb-presentation'),
    cartBadge: $('cartBadge')
  };

  const state = {
    collectionIndex: 0,
    subFilter: null,
    lookIndex: 0,             /* always points at the first available look — mirror never blank */
    size: DEFAULT_SIZE,
    view360: false,           /* 360° turntable on/off for the current look */
    turntableAngle: 0,        /* current turntable rotation (degrees) */
    views: [],                /* angle images for the current look */
    turnIndex: 0,             /* which angle image is facing front */
    _turntableLookId: null    /* cached look id for the built turntable */
  };

  let toastTimer = 0;

  /* ============================================================
     3 · HELPERS
     ============================================================ */
  const pad2 = (n) => String(n).padStart(2, '0');
  const money = (n) => `AED ${Math.round(Number(n) || 0).toLocaleString('en-US')}`;
  const mod = (n, m) => ((n % m) + m) % m;
  const clamp = (n, lo, hi) => Math.max(lo, Math.min(hi, n));

  function currentCollection() {
    return WARDROBE[state.collectionIndex];
  }

  /* every piece of the current edit, narrowed by the sub-chip */
  function filteredLooks() {
    const collection = currentCollection();
    if (!collection) return [];
    return state.subFilter
      ? collection.looks.filter((l) => l.sub === state.subFilter)
      : collection.looks;
  }

  /* the size options a look actually sells in — never invented */
  function sizesForLook(look) {
    if (look && Array.isArray(look.sizes) && look.sizes.length) return look.sizes.slice();
    return FALLBACK_SIZES.slice();
  }

  /* keep a valid dress picked at all times: the mirror and its compact
     details card may never sit empty while the wardrobe holds stock */
  function ensureLookSelection() {
    const list = filteredLooks();
    if (!list.length) { state.lookIndex = null; return null; }
    state.lookIndex = state.lookIndex == null ? 0 : mod(state.lookIndex, list.length);
    const look = list[state.lookIndex];
    const sizes = sizesForLook(look);
    if (sizes.indexOf(state.size) === -1) state.size = sizes[0];
    return look;
  }

  /* the one piece the mirror/card shows — first look whenever none picked */
  function selectedLook() {
    const list = filteredLooks();
    if (!list.length) return null;
    return list[mod(state.lookIndex == null ? 0 : state.lookIndex, list.length)];
  }

  function showToast(message, ms, options) {
    /* Delegate to the shared toast engine (script.js) when present so
       add-to-bag confirmations carry the same actionable View Bag → CTA
       and open the ONE shared bag drawer. */
    if (window.FAEE && typeof window.FAEE.toast === 'function') {
      window.FAEE.toast(message, Object.assign(
        { duration: Number(ms) > 0 ? Number(ms) : 0 },
        options || {}
      ));
      return;
    }
    if (!dom.toast) return;
    dom.toast.textContent = message;
    dom.toast.classList.add('is-visible');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => dom.toast.classList.remove('is-visible'), ms || 2400);
  }

  /* every image is a real FAEE piece; a category photo catches any failure */
  function guardImage(img, look, onBroken, onLoad) {
    let stage = 0;

    function fail() {
      stage += 1;
      if (stage === 1 && look.fallback && look.fallback !== look.image) {
        img.src = look.fallback;
        return;
      }
      img.removeEventListener('error', fail);
      if (onLoad) img.removeEventListener('load', load);
      img.removeAttribute('src');
      if (onBroken) onBroken();
    }

    function load() {
      img.removeEventListener('error', fail);
      if (onLoad) img.removeEventListener('load', load, { once: true });
      if (onLoad) onLoad();
    }

    img.addEventListener('error', fail);
    if (onLoad) img.addEventListener('load', load, { once: true });
    img.src = look.image;

    if (img.complete && img.naturalWidth > 0) load();
  }

  function setMirrorImage(look) {
    const img = dom.mirrorImg;
    if (!img) return;

    /* the dress must fill the arch completely — no letterboxing, no gap */
    img.style.width = '100%';
    img.style.height = '100%';
    img.style.objectFit = 'cover';
    img.style.objectPosition = 'center top';

    /* re-selecting the open look must not flash/reload the mirror */
    img.alt = look.alt || look.name;
    if (img.dataset.lookId === String(look.id) && img.classList.contains('is-loaded') && img.getAttribute('src')) {
      return;
    }

    img.dataset.lookId = String(look.id);
    img.classList.remove('is-loaded', 'is-broken');
    let stage = 0;

    img.onload = () => img.classList.add('is-loaded');
    img.onerror = () => {
      stage += 1;
      if (stage === 1 && look.fallback && look.fallback !== look.image) {
        img.src = look.fallback;
        return;
      }
      img.onload = null;
      img.onerror = null;
      img.removeAttribute('src');
      img.classList.add('is-broken');
    };

    img.alt = look.alt || look.name;
    img.src = look.image;

    if (img.complete && img.naturalWidth > 0) img.classList.add('is-loaded');
  }

  /* ============================================================
     4 · COLLECTION RAIL (left)
     ============================================================ */
  function buildCollectionRail() {
    if (!dom.collectionList) return;
    dom.collectionList.innerHTML = '';

    WARDROBE.forEach((collection, index) => {
      const li = document.createElement('li');

      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'lb-collection';
      btn.dataset.collection = collection.key;
      btn.dataset.index = String(index);
      btn.setAttribute('aria-pressed', 'false');
      btn.setAttribute('aria-label', `Browse the ${collection.name} collection`);

      const thumb = document.createElement('span');
      thumb.className = 'lb-collection-thumb';
      const thumbImg = document.createElement('img');
      thumbImg.alt = '';
      thumbImg.loading = 'lazy';
      thumbImg.decoding = 'async';
      guardImage(
        thumbImg,
        { image: collection.thumb, fallback: collection.thumbFallback },
        () => thumb.classList.add('is-broken')
      );
      thumb.appendChild(thumbImg);

      const name = document.createElement('span');
      name.className = 'lb-collection-name';
      name.textContent = collection.name;

      const arrow = document.createElement('span');
      arrow.className = 'lb-collection-arrow';
      arrow.setAttribute('aria-hidden', 'true');
      arrow.textContent = '›';

      btn.append(thumb, name, arrow);
      btn.addEventListener('click', () => activateCollection(index));
      li.appendChild(btn);
      dom.collectionList.appendChild(li);
    });
  }

  function paintCollectionRail() {
    if (!dom.collectionList) return;
    dom.collectionList.querySelectorAll('.lb-collection').forEach((btn) => {
      const active = Number(btn.dataset.index) === state.collectionIndex;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-pressed', String(active));
    });
  }

  function scrollRailToActive() {
    if (!dom.collectionList) return;
    const active = dom.collectionList.querySelector('.lb-collection.is-active');
    if (!active) return;

    if (dom.collectionList.scrollWidth > dom.collectionList.clientWidth + 4) {
      const left = active.offsetLeft - (dom.collectionList.clientWidth - active.offsetWidth) / 2;
      try { dom.collectionList.scrollTo({ left, behavior: 'smooth' }); }
      catch (err) { dom.collectionList.scrollLeft = left; }
    } else if (dom.collectionList.scrollHeight > dom.collectionList.clientHeight + 4) {
      const top = active.offsetTop - (dom.collectionList.clientHeight - active.offsetHeight) / 2;
      try { dom.collectionList.scrollTo({ top, behavior: 'smooth' }); }
      catch (err) { dom.collectionList.scrollTop = top; }
    }
  }

  /* ============================================================
     5 · SUB-CATEGORY FILTER PILLS (inside the wardrobe)
     ============================================================ */
  function renderSubBar() {
    if (!dom.subBar) return;
    const collection = currentCollection();
    if (!collection) return;

    /* pill order follows the category's configured sub list, so the
       lookbook mirrors collections.html exactly (configured subs stay
       selectable even before their first piece lands); any stocked sub
       that is not configured yet is appended rather than dropped */
    const configured = Array.isArray(collection.subs) ? collection.subs : [];
    const subs = [];
    configured.forEach((name) => {
      if (name && !subs.includes(name)) subs.push(name);
    });
    collection.looks.forEach((l) => {
      if (l.sub && !subs.includes(l.sub)) subs.push(l.sub);
    });

    const chips = [{ label: `All ${collection.name}`, sub: null }]
      .concat(subs.map((name) => ({ label: name, sub: name })));

    dom.subBar.innerHTML = '';
    chips.forEach((chip) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'lb-sub-chip' + (state.subFilter === chip.sub ? ' is-active' : '');
      btn.dataset.sub = chip.sub || '';
      btn.setAttribute('aria-pressed', String(state.subFilter === chip.sub));
      btn.setAttribute('aria-label', `Filter wardrobe to ${chip.label}`);
      btn.textContent = chip.label;
      btn.addEventListener('click', () => {
        state.subFilter = chip.sub;
        state.lookIndex = 0; /* first dress of the edit fills the mirror at once */
        state.size = DEFAULT_SIZE;
        paintEverything();
      });
      dom.subBar.appendChild(btn);
    });
  }

  /* ============================================================
     6 · CABINET HEAD + WARDROBE BAYS (vertical list)
     ============================================================ */
  function paintCabinetHead() {
    const collection = currentCollection();
    if (!collection) return;

    if (dom.collectionTitle) dom.collectionTitle.textContent = collection.name;
    if (dom.collectionSub) dom.collectionSub.textContent = collection.subtitle;

    /* View All mirrors the active edit — parent category, plus the sub
       filter when one is selected, using the same ?cat=/?sub= contract
       as collections.html */
    if (dom.viewAll) {
      let href = collection.viewAll;
      if (collection.crumb) {
        href = `collections.html?cat=${encodeURIComponent(collection.crumb)}`;
        if (state.subFilter) href += `&sub=${encodeURIComponent(state.subFilter)}`;
      }
      dom.viewAll.setAttribute('href', href);
    }
    if (dom.mirrorCat) dom.mirrorCat.textContent = collection.eyebrow;
    if (dom.cardEyebrow) dom.cardEyebrow.textContent = collection.eyebrow;
  }

  function createBay(look, lookNumber) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'lb-bay';
    btn.id = `lbBay-${String(look.id).replace(/[^a-zA-Z0-9_-]/g, '-')}`;
    btn.dataset.look = look.id;
    btn.dataset.index = String(lookNumber);
    btn.setAttribute('role', 'option');
    btn.setAttribute('aria-label', `Look ${pad2(lookNumber + 1)} — ${look.title}`);
    btn.setAttribute('aria-selected', String(lookNumber === state.lookIndex));

    if (lookNumber === state.lookIndex) btn.classList.add('is-active');

    const index = document.createElement('span');
    index.className = 'lb-bay-index';
    index.textContent = `LOOK ${pad2(lookNumber + 1)}`;

    const photo = document.createElement('span');
    photo.className = 'lb-bay-photo';
    const img = document.createElement('img');
    img.alt = look.alt || look.name;
    img.loading = 'lazy';
    img.decoding = 'async';
    guardImage(img, look, () => photo.classList.add('is-broken'));
    photo.appendChild(img);

    btn.append(index, photo);
    btn.addEventListener('click', () => selectLook(lookNumber));
    return btn;
  }

  function syncActiveBay() {
    if (!dom.bays) return;
    let activeId = '';
    dom.bays.querySelectorAll('.lb-bay').forEach((btn, i) => {
      const active = i === state.lookIndex;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-selected', String(active));
      if (active) activeId = btn.id;
    });
    if (activeId) dom.bays.setAttribute('aria-activedescendant', activeId);
    else dom.bays.removeAttribute('aria-activedescendant');
  }

  /* keep the chosen garment centred inside the wardrobe scroller only —
     never scroll the page or move the right-hand mirror */
  function revealActiveBay() {
    if (!dom.bays || state.lookIndex == null) return;
    const active = dom.bays.querySelector('.lb-bay.is-active');
    if (!active) return;
    if (dom.bays.scrollHeight <= dom.bays.clientHeight + 4) return;
    const box = dom.bays.getBoundingClientRect();
    const rect = active.getBoundingClientRect();
    const delta = (rect.top - box.top) - (dom.bays.clientHeight - rect.height) / 2;
    const max = dom.bays.scrollHeight - dom.bays.clientHeight;
    const top = clamp(dom.bays.scrollTop + delta, 0, max);
    try { dom.bays.scrollTo({ top, behavior: 'smooth' }); }
    catch (err) { dom.bays.scrollTop = top; }
  }

  function paintBays(opts) {
    if (!dom.bays) return;
    const options = opts || {};
    const list = filteredLooks();
    dom.bays.innerHTML = '';
    dom.bays.scrollTop = 0;
    list.forEach((look, i) => dom.bays.appendChild(createBay(look, i)));

    syncActiveBay();

    /* bring the chosen garment into view inside the wardrobe scroll —
       only after a deliberate pick, never by yanking the page on load */
    if (options.scroll) revealActiveBay();
  }

  /* ============================================================
     7 · MIRROR — always filled with the selected (or first) look
     ============================================================ */
  function renderMirror() {
    const look = selectedLook();
    const collection = currentCollection();
    const empty = !look;

    if (dom.mirrorNo) dom.mirrorNo.textContent = look ? `LOOK ${pad2((state.lookIndex || 0) + 1)}` : '— —';
    if (dom.mirrorCat) dom.mirrorCat.textContent = collection ? collection.eyebrow : '—';
    if (dom.mirrorEmpty) dom.mirrorEmpty.style.display = empty ? 'flex' : 'none';

    /* reset any in-progress drag when the mirror is not showing a live look */
    if (empty || !state.view360) {
      state.turntableAngle = 0;
      cancelTurntableIdle();
    }

    const img = dom.mirrorImg;
    if (img) {
      if (empty || state.view360) {
        img.style.display = 'none';
        img.classList.remove('is-loaded');
      } else {
        img.style.display = 'block';
        setMirrorImage(look);
      }
    }
    if (dom.turntable) {
      dom.turntable.style.display = (empty || !state.view360) ? 'none' : 'flex';
    }
    if (!empty && state.view360) {
      prepareTurntable(look);
    }
    if (dom.view360Btn) {
      dom.view360Btn.disabled = empty;
      dom.view360Btn.setAttribute('aria-pressed', String(state.view360));
      dom.view360Btn.style.display = empty ? 'none' : '';
    }
  }

  /* ============================================================
     8 · VIEW 360° TURNTABLE
     Drag/scrub rotation of the selected dress with subtle 3D
     perspective. Extra angle/view images are used when a look
     supplies them (look.views); otherwise the single catalogue
     photo is rotated in 3D space.
     ============================================================ */
  function resolveViews(look) {
    if (look.views && Array.isArray(look.views) && look.views.length) {
      return look.views.slice();
    }
    return [look.image];
  }

  function prepareTurntable(look) {
    const ring = dom.turntableRing;
    if (!ring) return;

    if (state._turntableLookId === look.id && ring.children.length > 0) {
      state.views = resolveViews(look);
      state.turnIndex = mod(state.turnIndex, state.views.length);
      repaintTurnImages();
      applyTurn();
      startTurntableIdle();
      return;
    }

    state._turntableLookId = look.id;
    state.views = resolveViews(look);
    state.turnIndex = 0;
    state.turntableAngle = 0;

    ring.innerHTML = '';
    state.views.forEach((src, i) => {
      const img = document.createElement('img');
      img.alt = look.alt || look.name;
      img.decoding = 'async';
      img.className = 'lb-turn-img' + (i === 0 ? ' is-active' : '');
      guardImage(img, { image: src, fallback: look.fallback }, null);
      ring.appendChild(img);
    });

    applyTurn();
    startTurntableIdle();
  }

  function repaintTurnImages() {
    const ring = dom.turntableRing;
    if (!ring) return;
    const n = Math.max(state.views.length, 1);
    const idx = mod(Math.round(state.turntableAngle / (360 / n)), n);
    ring.querySelectorAll('.lb-turn-img').forEach((img, i) => {
      img.classList.toggle('is-active', i === idx);
    });
    state.turnIndex = idx;
  }

  function applyTurn() {
    const ring = dom.turntableRing;
    if (!ring) return;
    const n = Math.max(state.views.length, 1);
    /* single photo: clamp so the dress never disappears behind itself;
       multiple angles: free rotation between detents */
    const visual = n === 1 ? clamp(state.turntableAngle, -60, 60) : state.turntableAngle;
    ring.style.transform = `rotateY(${visual}deg)`;
    repaintTurnImages();
  }

  function snapTurn() {
    const n = Math.max(state.views.length, 1);
    const step = 360 / n;
    state.turntableAngle = Math.round(state.turntableAngle / step) * step;
    repaintTurnImages();

    const ring = dom.turntableRing;
    if (ring) {
      ring.style.transition = `transform 0.5s var(--lb-ease)`;
      applyTurn();
      setTimeout(() => { if (ring) ring.style.transition = 'none'; }, 500);
    }
    startTurntableIdle();
  }

  /* turntable drag state */
  let turnDrag = false;
  let turnStartX = 0;
  let turnAngleStart = 0;

  /* subtle idle float so the turntable feels alive */
  let idleRAF = 0;
  let idleBase = 0;
  let idleStart = 0;

  function cancelTurntableIdle() {
    if (idleRAF) { cancelAnimationFrame(idleRAF); idleRAF = 0; }
  }

  function startTurntableIdle() {
    cancelTurntableIdle();
    if (!state.view360) return;
    idleBase = state.turntableAngle;
    idleStart = Date.now();
    idleTick();
  }

  function idleTick() {
    if (turnDrag) return;
    const t = (Date.now() - idleStart) / 6000;
    state.turntableAngle = idleBase + Math.sin(t) * 2.5;
    applyTurn();
    idleRAF = requestAnimationFrame(idleTick);
  }

  function nudgeTurn(delta) {
    if (!state.view360) return;
    cancelTurntableIdle();
    state.turntableAngle += delta;
    applyTurn();
    startTurntableIdle();
  }

  function toggleView360() {
    const look = selectedLook();
    if (!look) return;
    state.view360 = !state.view360;
    if (!state.view360) {
      state.turntableAngle = 0;
    }
    paintEverything();
  }

  function bindTurntableEvents() {
    const wrap = dom.turntable;
    const ring = dom.turntableRing;
    const btn = dom.view360Btn;
    if (!wrap || !ring || !btn) return;

    btn.addEventListener('click', toggleView360);

    wrap.addEventListener('pointerdown', (e) => {
      if (!state.view360) return;
      e.preventDefault();
      turnDrag = true;
      turnStartX = e.clientX;
      turnAngleStart = state.turntableAngle;
      cancelTurntableIdle();
      wrap.classList.add('is-dragging');
      ring.style.transition = 'none';
      try { wrap.setPointerCapture(e.pointerId); }
      catch (err) { /* older browsers — drag still works via move/up */ }
    });

    wrap.addEventListener('pointermove', (e) => {
      if (!turnDrag) return;
      state.turntableAngle = turnAngleStart + (e.clientX - turnStartX) * 0.45;
      applyTurn();
    });

    function endDrag() {
      if (!turnDrag) return;
      turnDrag = false;
      wrap.classList.remove('is-dragging');
      snapTurn();
    }
    wrap.addEventListener('pointerup', endDrag);
    wrap.addEventListener('pointercancel', endDrag);
    wrap.addEventListener('pointerleave', endDrag);

    /* release any stray drag if the pointer goes up elsewhere */
    window.addEventListener('pointerup', () => {
      if (turnDrag) { turnDrag = false; wrap.classList.remove('is-dragging'); }
    });
  }

  /* ============================================================
     9 · MIRROR CARD — price, size, Add to Cart (essential info)
     ============================================================ */
  function renderCard() {
    const look = selectedLook();
    const empty = !look;

    if (dom.presentation) dom.presentation.classList.toggle('is-empty', empty);
    if (dom.card) dom.card.classList.toggle('lb-card--empty', empty);

    if (dom.add) dom.add.disabled = empty;

    if (empty) {
      if (dom.sizes) dom.sizes.style.display = 'none';
      if (dom.counter) dom.counter.textContent = '— —';
      return;
    }

    if (dom.cardTitle) dom.cardTitle.textContent = look.title;
    if (dom.cardPrice) dom.cardPrice.textContent = money(look.price);
    if (dom.cardFit) dom.cardFit.textContent = look.fit;
    if (dom.counter) dom.counter.textContent = `${pad2(state.lookIndex + 1)} / ${pad2(filteredLooks().length)}`;
    if (dom.sizes) dom.sizes.style.display = '';
    buildSizes(look);
  }

  /* ============================================================
     10 · SIZES
     ============================================================ */
  function buildSizes(look) {
    if (!dom.sizes) return;
    const sizes = sizesForLook(look);
    if (sizes.indexOf(state.size) === -1) state.size = sizes[0];
    dom.sizes.innerHTML = '';

    sizes.forEach((size) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'lb-size' + (size === state.size ? ' is-selected' : '');
      btn.dataset.size = size;
      btn.textContent = size;
      btn.setAttribute('aria-pressed', String(size === state.size));
      btn.setAttribute('aria-label', `Select size ${size}`);
      btn.addEventListener('click', () => selectSize(size));
      dom.sizes.appendChild(btn);
    });
  }

  function selectSize(size) {
    const sizes = sizesForLook(selectedLook());
    if (sizes.indexOf(size) === -1) return;
    state.size = size;
    if (!dom.sizes) return;
    dom.sizes.querySelectorAll('.lb-size').forEach((btn) => {
      const active = btn.dataset.size === size;
      btn.classList.toggle('is-selected', active);
      btn.setAttribute('aria-pressed', String(active));
    });
  }

  /* ============================================================
     11 · BAG — shared FAEE bag (store/api.js · localStorage)
     ============================================================ */
  function resolveProductId(look) {
    const name = String(look.name || '').trim().toLowerCase();
    const sub = canonicalSubLabel(look.sub).toLowerCase();

    try {
      const catalogue = window.FAEE_LINK && window.FAEE_LINK.catalogue;
      if (Array.isArray(catalogue) && catalogue.length) {
        const bySubName = catalogue.filter((p) =>
          String(p.name || '').trim().toLowerCase() === name &&
          canonicalSubLabel(p.subcategory).toLowerCase() === sub
        );
        if (bySubName.length === 1) return bySubName[0].id;

        const byName = catalogue.filter((p) => String(p.name || '').trim().toLowerCase() === name);
        if (byName.length === 1) return byName[0].id;
      }
    } catch (err) { /* catalogue not ready — fall through */ }

    try {
      const products = window.FAEE && window.FAEE.products;
      if (Array.isArray(products) && products.length) {
        const bySubName = products.filter((p) =>
          String(p.name || '').trim().toLowerCase() === name &&
          String(p.sub || p.subcategory || '').trim().toLowerCase() === sub
        );
        if (bySubName.length && bySubName[0].product_id) return bySubName[0].product_id;

        const byName = products.filter((p) => String(p.name || '').trim().toLowerCase() === name);
        if (byName.length === 1 && byName[0].product_id) return byName[0].product_id;
      }
    } catch (err) { /* stay unlinked; the bag relinks on the next visit */ }

    return '';
  }

  function syncBadge(count) {
    if (!dom.cartBadge) return;
    if (count != null) dom.cartBadge.textContent = String(count);
    if (typeof dom.cartBadge.animate === 'function') {
      dom.cartBadge.animate(
        [{ transform: 'scale(1)' }, { transform: 'scale(1.5)' }, { transform: 'scale(1)' }],
        { duration: 340, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' }
      );
    }
  }

  function addToBag() {
    const look = selectedLook();
    if (!look) return;

    const entry = {
      product_id: resolveProductId(look),
      name: look.name,
      display: look.title,
      sub: look.sub,
      price: Number(look.price) || 0,
      size: state.size,
      image: look.image,
      qty: 1
    };

    let count = null;
    try {
      if (window.FAEE_API && window.FAEE_API.bag) {
        count = window.FAEE_API.bag.add(entry);
      }
    } catch (err) {
      showToast('THE BAG IS UNAVAILABLE RIGHT NOW — PLEASE RETRY');
      return;
    }

    if (count == null) {
      showToast('THE BAG IS UNAVAILABLE RIGHT NOW — PLEASE RETRY');
      return;
    }

    syncBadge(count);
    try { window.dispatchEvent(new CustomEvent('faee:bag-relinked')); } catch (err) { /* older browsers */ }
    showToast(
      `${look.title.toUpperCase()} · SIZE ${state.size} ADDED TO BAG`,
      0,
      { bag: true, actionAriaLabel: 'View bag and open the bag drawer' }
    );
  }

  /* ============================================================
     12 · RENDER STAGES
     ============================================================ */
  function paintEverything(opts) {
    const options = opts || {};
    ensureLookSelection();
    paintCollectionRail();
    paintCabinetHead();
    renderSubBar();
    paintBays(options);
    renderCard();
    renderMirror();
  }

  function selectLook(index) {
    const list = filteredLooks();
    if (!list.length) return;
    const focusedBay = document.activeElement && document.activeElement.closest
      ? document.activeElement.closest('.lb-bay')
      : null;
    state.lookIndex = mod(Number(index) || 0, list.length);
    /* a new dress choice always leaves the 360 view */
    state.view360 = false;
    state.turntableAngle = 0;
    state.views = [];
    state.turnIndex = 0;
    cancelTurntableIdle();
    ensureLookSelection();
    syncActiveBay();
    renderCard();
    renderMirror();
    revealActiveBay();
    if (focusedBay && dom.bays) {
      const nextBay = dom.bays.querySelector('.lb-bay.is-active');
      if (nextBay) {
        try { nextBay.focus({ preventScroll: true }); }
        catch (err) { nextBay.focus(); }
      }
    }
  }

  function activateCollection(index, opts) {
    const options = opts || {};
    state.collectionIndex = mod(Number(index) || 0, WARDROBE.length);
    state.subFilter = null;
    state.lookIndex = 0; /* auto-pick the first look so the arch never loads blank */
    state.size = DEFAULT_SIZE;
    state.view360 = false;
    paintEverything();

    if (!options.silent) {
      showToast(`${currentCollection().name.toUpperCase()} COLLECTION`, 1500);
      scrollRailToActive();
    }
  }

  /* ============================================================
     13 · EVENTS
     ============================================================ */
  function bindEvents() {
    /* collection rail keyboard: up / down moves between collections */
    if (dom.collectionList) {
      dom.collectionList.addEventListener('keydown', (e) => {
        if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
        const buttons = Array.from(dom.collectionList.querySelectorAll('.lb-collection'));
        const current = document.activeElement;
        const index = buttons.indexOf(current);
        if (index === -1) return;
        e.preventDefault();
        const next = mod(index + (e.key === 'ArrowDown' ? 1 : -1), buttons.length);
        buttons[next].focus();
      });
    }

    /* look navigation — explicit only; silent before the first pick */
    const canNavigate = () => state.lookIndex != null;
    if (dom.prev) dom.prev.addEventListener('click', () => { if (!canNavigate()) return; selectLook(state.lookIndex - 1); });
    if (dom.next) dom.next.addEventListener('click', () => { if (!canNavigate()) return; selectLook(state.lookIndex + 1); });

    /* wardrobe grid keyboard: up / down steps through looks inside the
       scrolling edit (left / right + Home / End are handled globally) */
    if (dom.bays) {
      dom.bays.addEventListener('keydown', (e) => {
        if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
        if (e.altKey || e.ctrlKey || e.metaKey) return;
        if (!canNavigate()) return;
        e.preventDefault();
        selectLook(state.lookIndex + (e.key === 'ArrowDown' ? 1 : -1));
      });
    }

    /* sizes + cart */
    if (dom.add) dom.add.addEventListener('click', addToBag);

    /* keyboard browsing anywhere on the page */
    window.addEventListener('keydown', (e) => {
      const target = e.target;
      const tag = target && target.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if (target && target.isContentEditable) return;

      /* in the 360 view: arrows nudge rotation, Escape exits */
      if (state.view360) {
        if (e.key === 'Escape') {
          e.preventDefault();
          toggleView360();
          return;
        }
        if (e.key === 'ArrowLeft') {
          e.preventDefault();
          nudgeTurn(-15);
          return;
        }
        if (e.key === 'ArrowRight') {
          e.preventDefault();
          nudgeTurn(15);
          return;
        }
        return;
      }

      if (!canNavigate()) return;

      if (e.key === 'ArrowLeft') {
        e.preventDefault();
        selectLook(state.lookIndex - 1);
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        selectLook(state.lookIndex + 1);
      } else if (e.key === 'Home') {
        e.preventDefault();
        selectLook(0);
      } else if (e.key === 'End') {
        e.preventDefault();
        selectLook(filteredLooks().length - 1);
      }
    });
  }

  /* ============================================================
     14 · BOOT
     ============================================================ */
  function applyLiveCatalogue(live) {
    if (!Array.isArray(live) || !live.length) return;
    /* remember what the visitor is looking at so the live re-paint
       never yanks them back to the first dress */
    const previousCollection = currentCollection();
    const previousLook = selectedLook();
    const previousKey = previousCollection && previousCollection.key;
    const previousLookId = previousLook && previousLook.id;

    WARDROBE = buildWardrobe(live);

    const collectionIndex = WARDROBE.findIndex((c) => c.key === previousKey);
    const targetIndex = collectionIndex >= 0 ? collectionIndex : state.collectionIndex;
    const targetCollection = WARDROBE[targetIndex];
    const lookIndex = (previousLookId && targetCollection)
      ? targetCollection.looks.findIndex((l) => l.id === previousLookId)
      : -1;

    state.collectionIndex = mod(targetIndex, WARDROBE.length);
    state.lookIndex = lookIndex >= 0 ? lookIndex : 0;
    state.subFilter = null;
    paintEverything({ scroll: true });
  }

  async function boot() {
    if (!dom.collectionList || !dom.bays) return;

    buildCollectionRail();
    buildSizes(null);
    bindEvents();
    bindTurntableEvents();

    /* paint at once with the curated edit, then extend with live
       store stock when the API answers (curated always works).
       The first look is auto-picked, so the gold arch is filled
       from the very first paint — never an empty black mirror. */
    activateCollection(0, { silent: true });

    try {
      applyLiveCatalogue(await loadCatalogue());
    } catch (err) {
      /* keep the curated edit */
    }

    /* refresh quietly when the API monitor confirms recovery */
    window.addEventListener('faee:api-online', async () => {
      try { applyLiveCatalogue(await loadCatalogue()); } catch { /* curated stays */ }
    });

    /* the shared bag is the source of truth for the badge */
    try {
      if (window.FAEE_API && window.FAEE_API.bag && dom.cartBadge) {
        dom.cartBadge.textContent = String(window.FAEE_API.bag.count());
      }
    } catch (err) { /* non-fatal */ }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }
})();
