const express = require("express");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const app = express();
const PORT = process.env.PORT || 3000;
const DATA_FILE = path.join(__dirname, "nexus-data.json");

app.use(express.json({ limit: "300kb" }));
// Serve only public assets, never the data file.
app.get("/logo.webp", (req, res) => res.sendFile(path.join(__dirname, "logo.webp")));

function readPosts() {
  try {
    if (!fs.existsSync(DATA_FILE)) return [];
    const data = JSON.parse(fs.readFileSync(DATA_FILE, "utf8"));
    return Array.isArray(data) ? data : [];
  } catch {
    return [];
  }
}

function savePosts(posts) {
  const temp = DATA_FILE + ".tmp";
  fs.writeFileSync(temp, JSON.stringify(posts, null, 2), "utf8");
  fs.renameSync(temp, DATA_FILE);
}

function clean(value, max) {
  return typeof value === "string" ? value.trim().slice(0, max) : "";
}

function findPost(posts, id) {
  return posts.find(post => post.id === id);
}

app.get("/api/health", (req, res) => {
  res.json({ status: "ok", service: "TALON" });
});

app.get("/api/posts", (req, res) => {
  const posts = readPosts().sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
  res.json(posts.map(({ownerHash, ...publicPost}) => publicPost));
});

app.post("/api/posts", (req, res) => {
  const author = clean(req.body.author, 24);
  const title = clean(req.body.title, 100);
  const code = typeof req.body.code === "string" ? req.body.code.slice(0, 20000) : "";
  const description = clean(req.body.description, 3000);
  const type = req.body.type === "question" ? "question" : req.body.type === "algorithm" ? "algorithm" : "code";
  const allowedLanguages = ["Python", "JavaScript", "HTML/CSS", "C", "C++", "Java", "기타"];
  const allowedLicenses = ["CC BY 4.0", "MIT", "All Rights Reserved", "Public Domain"];
  const lang = req.body.language || req.body.category;
  const language = allowedLanguages.includes(lang) ? lang : lang === "C/C++" ? "C++" : "기타";
  const license = allowedLicenses.includes(req.body.license) ? req.body.license : "All Rights Reserved";

  if (author.length < 2) return res.status(400).json({ error: "닉네임은 2글자 이상 입력해 줘." });
  if (!title) return res.status(400).json({ error: "제목을 입력해 줘." });
  if (!code.trim()) return res.status(400).json({ error: "공유할 코드를 입력해 줘." });

  const posts = readPosts();
  if (posts.length >= 1000) return res.status(429).json({ error: "게시글이 너무 많아. 잠시 후 다시 시도해 줘." });

  const post = {
    id: crypto.randomUUID(),
    author,
    title,
    description,
    code,
    type,
    category: clean(req.body.category, 30) || language,
    ownerHash: typeof req.body.ownerToken === "string" && req.body.ownerToken.length >= 20 ? crypto.createHash("sha256").update(req.body.ownerToken).digest("hex") : "",
    language,
    license,
    complexity: clean(req.body.complexity, 100),
    likes: 0,
    copies: 0,
    comments: [],
    createdAt: new Date().toISOString()
  };
  posts.push(post);
  savePosts(posts);
  const {ownerHash, ...publicPost} = post;
  res.status(201).json(publicPost);
});

app.post("/api/posts/:id/like", (req, res) => {
  const posts = readPosts();
  const post = findPost(posts, req.params.id);
  if (!post) return res.status(404).json({ error: "게시글을 찾을 수 없어." });
  post.likes += 1;
  savePosts(posts);
  res.json({ likes: post.likes });
});

app.post("/api/posts/:id/copy", (req, res) => {
  const posts = readPosts();
  const post = findPost(posts, req.params.id);
  if (!post) return res.status(404).json({ error: "게시글을 찾을 수 없어." });
  post.copies += 1;
  savePosts(posts);
  res.json({ copies: post.copies });
});

app.post("/api/posts/:id/comments", (req, res) => {
  const posts = readPosts();
  const post = findPost(posts, req.params.id);
  if (!post) return res.status(404).json({ error: "게시글을 찾을 수 없어." });

  const author = clean(req.body.author, 24);
  const text = clean(req.body.text, 1000);
  if (author.length < 2) return res.status(400).json({ error: "닉네임은 2글자 이상 입력해 줘." });
  if (!text) return res.status(400).json({ error: "댓글 내용을 입력해 줘." });
  if (post.comments.length >= 500) return res.status(429).json({ error: "댓글이 너무 많아." });

  post.comments.push({
    id: crypto.randomUUID(),
    author,
    text,
    createdAt: new Date().toISOString()
  });
  savePosts(posts);
  res.status(201).json(post.comments[post.comments.length - 1]);
});

app.post("/api/posts/:id/accept", (req, res) => {
  const posts = readPosts();
  const post = findPost(posts, req.params.id);
  if (!post || post.type !== "question") return res.status(404).json({error:"질문을 찾을 수 없어."});
  const token = req.body.ownerToken;
  if (!post.ownerHash || typeof token !== "string" || crypto.createHash("sha256").update(token).digest("hex") !== post.ownerHash) return res.status(403).json({error:"질문 작성자만 채택할 수 있어."});
  if (!Array.isArray(post.comments) || !post.comments.some(c => c.id === req.body.answerId)) return res.status(400).json({error:"답변을 찾을 수 없어."});
  post.acceptedAnswer = req.body.answerId;
  savePosts(posts);
  res.json({ok:true});
});

app.get("*", (req, res) => {
  res.sendFile(path.join(__dirname, "index.html"));
});

app.listen(PORT, () => {
  console.log(`TALON is running at http://localhost:${PORT}`);
});
