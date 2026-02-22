# Admin panel login

The admin panel (Next.js app in `Admin/my-next-app`) logs in via the same backend as the rest of the app: **mobile** (or email) + **password**. Only users with `role: 'admin'` can access the panel.

## 1. Create the first admin user (script)

From the **backend** folder, run the seed script so an admin user exists.

### Option A – Default admin (easiest)

If no admin exists yet, this creates one with:

- **Mobile:** `9999999999`
- **Password:** `admin123`

```bash
cd backend
npm run seed-admin
```

Or:

```bash
cd backend
node scripts/seed-admin.js
```

### Option B – Your own mobile and password

**Using environment variables:**

```bash
cd backend
SEED_ADMIN_MOBILE=9876543210 SEED_ADMIN_PASSWORD=YourSecurePass npm run seed-admin
```

**Using CLI arguments:**

```bash
cd backend
node scripts/seed-admin.js 9876543210 YourSecurePass
```

- Use a **10-digit mobile** (digits only; other characters are stripped).
- If a user with that mobile already exists, they are **updated** to admin with the new password.
- If not, a new user is created with name `"Admin"`, `role: 'admin'`, and `adminRole: 'super_admin'`.

### Requirements

- **MongoDB** must be running and reachable (set `MONGODB_URI` in `backend/.env` if needed).
- Script loads `backend/.env` automatically.

---

## 2. Log in to the admin panel

1. Start the backend (e.g. `npm run dev` in `backend`).
2. Start the admin app: `cd Admin/my-next-app && npm run dev`.
3. Open the login page (e.g. `http://localhost:3000/login`).
4. Use:
   - **Email or mobile:** the admin’s mobile (e.g. `9999999999` or `9876543210`) or email if you set one.
   - **Password:** the password you set (e.g. `admin123` or `YourSecurePass`).

The panel calls `POST /api/auth/login`. If the user has `role: 'admin'`, it stores the token and redirects to the dashboard.

---

## 3. Summary

| Step | Command / action |
|------|-------------------|
| Create default admin | `cd backend && npm run seed-admin` |
| Create custom admin | `cd backend && node scripts/seed-admin.js 9876543210 YourPassword` |
| Login URL | Admin app base URL (e.g. `http://localhost:3000/login`) |
| Login field | Mobile (or email) + password |

After the script runs, use the same mobile and password on the admin login page to access the panel.
