# 26dec-auto: Sales Dashboard

Admin uploads an Excel file and sees every region. North and South see only their own rows.
The database (Supabase Row Level Security) enforces this, not the web page.

| File | What it is |
|---|---|
| `index.html` | Login page and dashboard |
| `app.js` | Login, slicers, charts, Excel upload |
| `config.js` | Supabase address and public key |

Excel columns, in this order: `Order ID | Order Date | Region | Product | Sales (INR)`. Region must be North or South.
Each upload replaces all existing data. If any row has an error, nothing changes.
