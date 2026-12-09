# Echo United Alliances — website

A static React build that talks straight to Supabase. No server, no API layer
of its own: every page is one indexed read behind the publishable key, which is
what makes it deployable to GitHub Pages.

## Run it locally

```bash
cp .env.example .env.local     # fill in the two values from Supabase → API
npm install
npm run dev
```

## Pages

| route | what it is |
|---|---|
| `/` | Identity, the globe, the eight divisions, then search |
| `/divisions` | All eight, with their own figures |
| `/d/:code` | A division: its roster and its network lit on the globe |
| `/d/:code/:slug` | A carrier: route map, hubs, fleet, busiest routes |
| `/airlines` | All 590, filterable by division and country |
| `/airports/:iata` | Every alliance carrier serving one airport |
| `/network` | The whole network, filterable by division |
| `/search` | Cross-carrier results, up to two stops |
| `/book` | Passengers, mock checkout, real PNR |
| `/trips` | Retrieve a booking with a PNR and a surname |

## Two things that are deliberate

**HashRouter, not BrowserRouter.** GitHub Pages has no server to rewrite
unknown paths back to `index.html`, so `/d/kyra/emirates` would 404 on refresh.
The hash keeps every route client-side.

**The booking write is one RPC.** A guest has no privileges on `bookings`,
`passengers` or `booking_segments`, and should not get any. `create_booking()`
is security definer, validates every field, and writes all three in one
transaction — which it has to anyway, because the inventory trigger on
segments counts the passengers inserted before it.

## The globe

`src/components/Globe.tsx` draws the network in three buffers — arcs as one
`LineSegments` with vertex colours, airports as one `Points` cloud, the sphere
itself — so the scene is three draw calls no matter how much network is loaded.
Arcs draw themselves on via a shader uniform rather than by rebuilding the
buffer each frame. The data is `mv_network_arcs` and `mv_network_nodes`: the
busiest 1,200 city pairs with coordinates already attached, because 123,080
routes will not render in a browser.

## Deploying to GitHub Pages

There is no deploy workflow. **Settings → Pages** is set to source: branch
`main`, path `/`, so GitHub serves the files committed at the repository root
and pushing them *is* the deploy.

So publishing is two steps, both local:

```bash
npm --prefix web run publish     # builds, and writes a page for every address
git add -A && git commit -m "..." && git push
```

The build reads `web/.env.local` (`VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`),
which is not in the repository. Building locally is deliberate: in CI an unset
variable substitutes an *empty string*, which once shipped a bundle with no
credentials and served a blank white page over a working site.

Both Supabase values are safe to expose: they are compiled into a public
JavaScript bundle and are meant to be. The publishable key identifies the
project; it authorises nothing. What protects the data is the row level
security in `database/sql/08_rls_policies.sql`.

Push once per batch of changes. Several pushes in quick succession make the
Pages build fail -- a build already in flight cancels the next -- and the
failure is a bare "Page build failed" with a zero duration.
