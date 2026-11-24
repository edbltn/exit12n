Introduce the site: the front page at exit12n.org that explains Exit 12N to neighbours, and the dispatcher that sends every address the app used to answer at the root to the app's new home under /map/.

The pages are static HTML in the look of sphericalharmonics.org, as Eric asked on 2026-11-23: its typefaces, colours, masthead, section nav, numbered collapsible sections and footer, from a stylesheet of its own (`style/site.css`, the main site's `assets/site.css` kept to the parts used here, same class names and tokens). The front page's content comes from the repo's README, the results page and the advocacy email threads; the names in its thank-you section are for Eric to confirm before they are published. The results page takes the same look by linking `/style/site.css`.

## Files

- `10-find-the-old-link.ts`: Ask whether an address (a path, a query, a hash) is one the app made, by the app's query names and its sign-in hashes, and write the inline script that sends it to the same query and hash under /map/ (`mapAddressFor`, `dispatcherSource`; test beside it).
- `20-front-page.html`: The front page: the question, then numbered sections (the ramp, the map, results, representatives, story, thanks); slots for the receiver, the dispatcher and the shared frame.
- `25-page-frame.html`: The parts every page shares, cut out by name: the head's stylesheet and theme lines, the masthead with its nav, the footer.
- `30-not-found.html`: The page for an address with nothing behind it (GitHub Pages serves it as 404); it runs the same dispatcher first, because the old not-found page served the app.
- `40-build-the-front-page.mjs`: Fill the slots and write the pages, `data/`, `style/` and the logo into a new folder for `70-deploy-the-prototype/34-publish-the-root-site.sh`.
- `50-data-index.html`: The Data section at /data/: the list of short data analyses, newest first.
- `60-data-post-template.html`: The template for one data post (title, date, a few paragraphs, one or two charts, sources). A post is a folder `posts/<slug>/` with its `index.html` written from this; the build publishes it at /data/<slug>/.
- `style/`: The stylesheet, its five font files (Latin Modern Roman and one CMU Serif cut, copied from the main site) and the banner picture of the ramp.
- `logo.png`: Spherical Harmonics' mark, the same file as the results page's.
