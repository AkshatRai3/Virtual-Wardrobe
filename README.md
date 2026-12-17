# Closet Club — Virtual Wardrobe

A personal wardrobe and outfit generator built with plain HTML, CSS, and JavaScript. No build step or package install is required.

## Run locally

From this folder, start a simple local server:

```sh
python3 -m http.server 8000
```

Then open [http://localhost:8000](http://localhost:8000). Serving the files over HTTP lets the browser safely analyze the local images.

## Included

- Automatic background removal for opaque garment photos and dominant-color sampling from the foreground.
- Visual garment category recognition for items without a `category` override, with filename inference as a fallback.
- Outfit generator with occasion filtering, color-harmony scoring, and lockable pieces.
- Drag-and-drop and tap-to-equip outfit builder, wardrobe search, and category filters.
- Live color palette and outfit verdict, plus favorites and a dark theme saved in browser storage.
- Twelve editable sample pieces in `wardrobe.js`, illustrated with local SVGs in `images/`.

To add a garment, put its image under `images/` and add an entry to `WARDROBE_ITEMS` in `wardrobe.js`. The browser cannot automatically enumerate files in a folder, so each image needs an entry:

```js
{ id: "my-shirt", name: "Blue striped shirt", image: "images/my-shirt.jpg" }
```

Leave out `category` to use visual recognition; add a `category` override (`top`, `bottom`, `shoes`, or `outerwear`) if the prediction needs correcting. Filename inference is used if visual recognition is unavailable. `color`, `hex`, and `tone` overrides are also supported.

Opaque images are processed for background removal; images that already contain transparency skip that step. Use a clear photo with one garment filling the frame for best results.

## Browser AI and privacy

The background-removal library and AI models are downloaded from their providers on first use and cached by the browser. Depending on which features are needed, the initial download can be roughly 300–340 MB. **Your garment images are processed in the browser and are not uploaded.** An internet connection is needed for the initial library/model downloads.

The background-removal library is `@imgly/background-removal` (AGPL-3.0); garment recognition uses Transformers.js and the MIT-licensed `Xenova/clip-vit-base-patch32` model. Review third-party license terms before redistributing the app.