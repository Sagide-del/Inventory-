# Stockfolio

Medical supply inventory, quotations, sales and printable invoices. Node.js serves a responsive frontend and a same-origin JSON API. A SQLite database stores workspace records on the server.

## Run locally

Install Node.js 24 or later. From the project directory:

```sh
npm start
```

Open http://127.0.0.1:8080. No dependency installation is required. The database starts empty at `data/medstock.sqlite` and persists across restarts. Choose your business name and currency in Settings before importing products. The initial currency is KES.

To exercise the login page locally, set `MEDSTOCK_PASSWORD` before running the server. The default username is `medstock`. With no password, the loopback-only development server opens the workspace directly.

## Inventory workflow

1. Open **Inventory**, then choose **Import CSV** or **Add product**. Download the template to see the columns. Excel and Google Sheets can export CSV.
2. Preview the file and fix flagged rows. Import accepts up to 1,000 new item/batch rows in one transaction. Use **Receive stock** to increase an existing batch.
3. Create a quotation or use **Record sale**. Quotations keep stock available. A confirmed sale allocates across eligible batches starting with the earliest expiry, deducts stock, and creates a numbered invoice. Price and quantity agreed in the quotation carry through.
4. Preview branded invoices and print or save them as PDFs. Record payments with amount, method and reference. Partial payments update the balance due.

CSV columns are `name,sku,unit,price,quantity,batch,expiry`. Batch and expiry may be blank. Use a decimal point for prices, whole numbers for quantities, and YYYY-MM-DD for expiry. A SKU and batch pair is unique, ignoring letter case. Use consistent unit labels across batches of the same product.

## Business files

Upload PDF, PNG, JPEG, CSV or XLSX files in **Files**. Downloads require an active session on a password-configured server. Files are stored in SQLite with a 5 MB per-file limit and 100 MB workspace limit. Use CSV for inventory import. XLSX files can be stored and downloaded.

Issuer details come from `STOCKFOLIO_BUSINESS_ADDRESS`, `STOCKFOLIO_BUSINESS_EMAIL` and `STOCKFOLIO_BUSINESS_PHONE`, and are shown in **Settings**. Use **Settings → Payments and tax** to configure Paybill or Till, bank transfer details and the business KRA PIN before issuing invoices. An optional Paybill account reference defaults to the invoice number. Legacy documents without saved billing details display the current settings. To record a KRA reference after issuing the tax invoice externally, choose **Invoices → eTIMS reference**. Payment entries are records of money received elsewhere. The app does not process card or M-Pesa transactions or generate tax authority invoices.

## GitHub first

Run `npm test`. Create an empty repository under your GitHub account and run the following from this folder, replacing the example repository URL:

```sh
git init -b main
git add .
git commit -m "Initial Stockfolio release"
git remote add origin https://github.com/YOUR-ACCOUNT/medstock.git
git push -u origin main
```

GitHub Actions runs tests on pushes and pull requests. GitHub Pages serves static files and cannot run the Node.js API or SQLite database. To deploy the full app, connect this repository to a Node.js or container host that supports an HTTPS endpoint and a persistent volume.

## Host configuration

- Use Node.js 24, start with `npm start`, and set `HOST=0.0.0.0` and the port expected by your host.
- Set `MEDSTOCK_PASSWORD` as a secret and optionally set `MEDSTOCK_USER` (defaults to `medstock`). The server requires a password when listening on a network interface. Serve the deployment over HTTPS and set `MEDSTOCK_SECURE_COOKIE=1` on the HTTPS deployment.
- Set `MEDSTOCK_DB` to a writable path on the persistent volume. When using the Dockerfile, mount the volume at `/app/data` and make it writable by the container's Node user.
- Use a single application instance with this SQLite deployment. Back up the database with SQLite-aware tooling.
- The MVP uses one workspace login. Server restarts expire active login sessions. Staff roles, patient records, and local tax integrations are outside this version. Browser-local records from the earlier preview are separate from this new database.

The bundled DM Sans font is distributed under its SIL Open Font License in `licenses/`.

## Continue with Google

In Google Cloud, create an OAuth client ID for a **Web application**. Add the
deployed Stockfolio HTTPS origin to Authorized JavaScript origins, and add that
origin followed by `/api/auth/google/callback` to Authorized redirect URIs. If
the consent screen uses Testing mode, add the intended account as a test user.

Set these Railway variables and redeploy:

- `STOCKFOLIO_PUBLIC_ORIGIN` — the deployed HTTPS origin, without a path.
- `STOCKFOLIO_GOOGLE_CLIENT_ID` — the OAuth client ID.
- `STOCKFOLIO_GOOGLE_CLIENT_SECRET` — the OAuth client secret, stored in Railway.
- `STOCKFOLIO_GOOGLE_ALLOWED_EMAILS` — comma-separated approved Google addresses.
- `MEDSTOCK_SECURE_COOKIE=1` — use secure sign-in cookies over HTTPS.

Continue with Google appears after the Google configuration is set. Approved
accounts share this deployment's existing workspace. Keep the existing
password login configured as a fallback.

## Medistra branding

This deployment automatically uses Medistra Therapeutics Ltd as the issuer on
new quotations and invoices. Configure the approved address, email and logo
once in Railway using `STOCKFOLIO_BUSINESS_ADDRESS`,
`STOCKFOLIO_BUSINESS_EMAIL` and `STOCKFOLIO_BUSINESS_LOGO_BASE64`.
The logo value is the base64 contents of a PNG or JPEG. Use an optimized
image to keep the variable small. Previously saved branding is retained when
a variable is omitted. Previously issued documents keep their issuer snapshots.

## Public website

`backend/site.mjs` holds the website catalogue, contact details, opening hours, and the shared header and footer. Edit the `products` list there to add or change items. Give a product an `image` name to show it as a card using `frontend/products/<image>.webp`; without one it is listed by name. Products added with a photo in the staff workspace also appear on the site. Source photos are in `originals/`.

Website enquiries are limited to 5 per visitor and 100 overall in each 10 minute window.
