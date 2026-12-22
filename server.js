require('dotenv').config();
const express = require('express'), fs = require('fs'), path = require('path'), crypto = require('crypto');
const { DatabaseSync } = require('node:sqlite');
const { ADMIN_PASSWORD, PORT = 3000 } = process.env;
if (!ADMIN_PASSWORD || ADMIN_PASSWORD === 'muda-esta-senha') { console.error('Define uma ADMIN_PASSWORD no ficheiro .env'); process.exit(1); }

const PRICE = 10000, SUBS = ['Otaku', 'Legacy', 'Faith'], SIZES = ['M', 'L', 'XL', '2XL', '3XL'];
const uploads = path.join(__dirname, 'data', 'uploads');
fs.mkdirSync(uploads, { recursive: true });
const db = new DatabaseSync(path.join(__dirname, 'data', 'loja.db'));
db.exec(`CREATE TABLE IF NOT EXISTS products(id TEXT PRIMARY KEY, title TEXT, sub TEXT, image TEXT);
CREATE TABLE IF NOT EXISTS orders(id INTEGER PRIMARY KEY, code TEXT, items TEXT, total INTEGER, status TEXT DEFAULT 'novo', created TEXT DEFAULT CURRENT_TIMESTAMP, UNIQUE(code, items));`);

// Os produtos originais são lidos do próprio site, para o servidor validar os pedidos
const html = fs.readFileSync(path.join(__dirname, 'public', 'index.html'), 'utf8');
const builtin = new Map([...html.matchAll(/\{ id: "([\w-]+)", file: "[^"]+", title: "([^"]+)"/g)].map(m => [m[1], m[2]]));

const app = express();
app.use('/api/admin', (req, res, next) => {
  const hash = s => crypto.createHash('sha256').update(s).digest();
  crypto.timingSafeEqual(hash(req.get('x-password') || ''), hash(ADMIN_PASSWORD)) ? next() : res.status(401).json({ error: 'Senha errada' });
});
const small = express.json({ limit: '50kb' });
const products = () => db.prepare('SELECT * FROM products').all();
app.get('/api/products', (req, res) => res.json(products()));

app.post('/api/orders', small, (req, res) => {
  const { code, items } = req.body || {};
  if (!/^NK-\d{4}-\d{4}$/.test(code) || !Array.isArray(items) || !items.length || items.length > 50) return res.status(400).json({ error: 'Pedido inválido' });
  const titles = new Map([...builtin, ...products().map(p => [p.id, p.title])]);
  const clean = [];
  for (const i of items) {
    if (!titles.has(i?.id) || !SIZES.includes(i.size) || !Number.isInteger(i.qty) || i.qty < 1 || i.qty > 100) return res.status(400).json({ error: 'Artigo inválido' });
    clean.push({ id: i.id, title: titles.get(i.id), size: i.size, color: String(i.colorName).slice(0, 30), qty: i.qty });
  }
  const total = clean.reduce((s, i) => s + i.qty * PRICE, 0); // o preço nunca vem do cliente
  db.prepare('INSERT OR IGNORE INTO orders(code, items, total) VALUES(?,?,?)').run(code, JSON.stringify(clean), total);
  res.status(201).json({ code, total });
});

app.get('/api/admin/orders', (req, res) => res.json(db.prepare('SELECT * FROM orders ORDER BY id DESC LIMIT 200').all()));
app.patch('/api/admin/orders/:id', small, (req, res) => {
  if (!['novo', 'pago', 'entregue', 'cancelado'].includes(req.body?.status)) return res.sendStatus(400);
  db.prepare('UPDATE orders SET status=? WHERE id=?').run(req.body.status, req.params.id);
  res.sendStatus(204);
});
app.post('/api/admin/products', express.json({ limit: '8mb' }), (req, res) => {
  const { title, sub, image } = req.body || {};
  const m = /^data:image\/(png|jpeg|webp);base64,(.+)$/.exec(image || '');
  if (!title?.trim() || !SUBS.includes(sub) || !m) return res.status(400).json({ error: 'Preenche o nome, a coleção e uma imagem PNG, JPG ou WebP' });
  const id = crypto.randomUUID(), file = `${id}.${m[1]}`;
  fs.writeFileSync(path.join(uploads, file), Buffer.from(m[2], 'base64'));
  db.prepare('INSERT INTO products VALUES(?,?,?,?)').run(id, title.trim().slice(0, 60), sub, `/uploads/${file}`);
  res.status(201).json({ id });
});
app.delete('/api/admin/products/:id', (req, res) => {
  const p = db.prepare('SELECT image FROM products WHERE id=?').get(req.params.id);
  if (p) { fs.rmSync(path.join(uploads, path.basename(p.image)), { force: true }); db.prepare('DELETE FROM products WHERE id=?').run(req.params.id); }
  res.sendStatus(204);
});

app.use('/uploads', express.static(uploads));
app.use(express.static(path.join(__dirname, 'public')));
app.listen(PORT, () => console.log(`Loja: http://localhost:${PORT}  |  Painel: http://localhost:${PORT}/admin.html`));
