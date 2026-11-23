Introduce the site: the front page at exit12n.org that explains Exit 12N to neighbours, and the dispatcher that sends every address the app used to answer at the root to the app's new home under /map/.

The front page is one static HTML file with its styles and a small script inline, in the plain look the project's Minimalism rules set (one typeface, one accent, no boxes). Its content comes from the repo's README, the results page and the advocacy email threads; the names in its thank-you section are for Eric to confirm before it is published.

## Files

- `10-find-the-old-link.ts`: Ask whether an address (a path, a query, a hash) is one the app made, by the app's query names and its sign-in hashes, and write the inline script that sends it to the same query and hash under /map/ (`mapAddressFor`, `dispatcherSource`; test beside it).
- `20-front-page.html`: The front page: the introduction, the link to the map, the results, the thank-you section; slots for the receiver and the dispatcher.
- `30-not-found.html`: The page for an address with nothing behind it (GitHub Pages serves it as 404); it runs the same dispatcher first, because the old not-found page served the app.
- `40-build-the-front-page.mjs`: Fill the slots and write both pages and the logo into a new folder for `70-deploy-the-prototype/34-publish-the-root-site.sh`.
- `logo.png`: Spherical Harmonics' mark, the same file as the results page's.
