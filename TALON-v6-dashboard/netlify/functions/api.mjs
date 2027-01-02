import { getStore } from '@netlify/blobs';
import { createHash, randomUUID } from 'node:crypto';

const store = getStore('talon-community');
const DATA_KEY = 'posts-v1';

const json = (data, status = 200) => new Response(JSON.stringify(data), {
  status,
  headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }
});
const fail = (status, message) => json({ error: message }, status);
const clean = (value, max) => typeof value === 'string' ? value.trim().slice(0, max) : '';
const hashToken = token => createHash('sha256').update(token).digest('hex');

async function readPosts() {
  const data = await store.get(DATA_KEY, { type: 'json', consistency: 'strong' });
  if (data === null) return [];
  if (!Array.isArray(data)) throw new Error('게시글 데이터 형식이 올바르지 않습니다.');
  return data.map(post => ({
    ...post,
    likes: Array.isArray(post.likedBy) ? post.likedBy.length : (Number(post.likes) || 0),
    copies: Number(post.copies) || 0,
    comments: Array.isArray(post.comments) ? post.comments : [],
    likedBy: Array.isArray(post.likedBy) ? post.likedBy : []
  }));
}
async function savePosts(posts) {
  await store.setJSON(DATA_KEY, posts);
}
function publicPost(post, clientId) {
  const { ownerHash, viewedBy, likedBy = [], ...visible } = post;
  return { ...visible, likes: likedBy.length, liked: typeof clientId === 'string' && likedBy.includes(clientId) };
}
function requireOwner(post, token) {
  return Boolean(post?.ownerHash && typeof token === 'string' && token.length >= 32 && hashToken(token) === post.ownerHash);
}

export default async function handler(request) {
  try {
    const url = new URL(request.url);
    const route = url.searchParams.get('route') || '/';
    const routeUrl = new URL(route, 'https://talon.invalid');
    const pathname = routeUrl.pathname;
    const method = request.method.toUpperCase();
    const clientId = routeUrl.searchParams.get('clientId') || '';

    if (method === 'GET' && pathname === '/api/health') {
      return json({ status: 'ok', service: 'TALON', storage: 'netlify-blobs' });
    }

    if (method === 'GET' && pathname === '/api/posts') {
      const posts = await readPosts();
      posts.sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
      return json(posts.map(post => publicPost(post, clientId)));
    }

    const body = method === 'GET' || method === 'HEAD' ? {} : await request.json().catch(() => ({}));

    if (method === 'POST' && pathname === '/api/posts') {
      const author = clean(body.author, 24);
      const title = clean(body.title, 100);
      const description = clean(body.description, 3000);
      const code = typeof body.code === 'string' ? body.code.slice(0, 20000) : '';
      const type = ['question', 'algorithm'].includes(body.type) ? body.type : 'code';
      const allowedLanguages = ['Python', 'JavaScript', 'HTML/CSS', 'C', 'C++', 'Java', '기타', '알고리즘'];
      const rawLanguage = body.language || body.category;
      const language = allowedLanguages.includes(rawLanguage) ? rawLanguage : rawLanguage === 'C/C++' ? 'C++' : '기타';
      const allowedLicenses = ['CC BY 4.0', 'MIT', 'All Rights Reserved', 'Public Domain'];
      const license = allowedLicenses.includes(body.license) ? body.license : 'All Rights Reserved';
      const ownerToken = typeof body.ownerToken === 'string' ? body.ownerToken : '';

      if (author.length < 2) return fail(400, '닉네임은 2글자 이상 입력해 줘.');
      if (!title) return fail(400, '제목을 입력해 줘.');
      if (type === 'question' && !description) return fail(400, '질문 내용을 입력해 줘.');
      if (type !== 'question' && !code.trim()) return fail(400, '공유할 코드를 입력해 줘.');
      if (ownerToken.length < 32) return fail(400, '게시글 소유 토큰을 만들지 못했어. 페이지를 새로고침해 줘.');

      const posts = await readPosts();
      if (posts.length >= 1000) return fail(429, '게시글이 너무 많아.');
      const created = {
        id: randomUUID(), author, title, description, code, type,
        category: clean(body.category, 30) || language,
        language, license, complexity: clean(body.complexity, 100),
        ownerHash: hashToken(ownerToken), likes: 0, likedBy: [], copies: 0,
        comments: [], acceptedAnswer: null, createdAt: new Date().toISOString()
      };
      posts.push(created);
      await savePosts(posts);
      return json(publicPost(created), 201);
    }

    const match = pathname.match(/^\/api\/posts\/([^/]+)(?:\/(like|copy|comments|accept|view))?$/);
    if (!match) return fail(404, '요청한 주소를 찾을 수 없어.');
    const postId = decodeURIComponent(match[1]);
    const action = match[2] || '';
    const posts = await readPosts();
    const post = posts.find(item => item.id === postId);
    if (!post) return fail(404, '게시글을 찾을 수 없어.');

    if (method === 'PATCH' && !action) {
      if (!requireOwner(post, body.ownerToken)) return fail(403, '이 게시글을 작성한 브라우저에서만 수정할 수 있어.');
      const title = clean(body.title, 100);
      const description = clean(body.description, 3000);
      const code = typeof body.code === 'string' ? body.code.slice(0, 20000) : '';
      if (!title) return fail(400, '제목을 입력해 줘.');
      if (post.type === 'question' && !description) return fail(400, '질문 내용을 입력해 줘.');
      if (post.type !== 'question' && !code.trim()) return fail(400, '공유할 코드를 입력해 줘.');
      const allowedLicenses = ['CC BY 4.0', 'MIT', 'All Rights Reserved', 'Public Domain'];
      Object.assign(post, {
        title, description, code,
        category: clean(body.category, 30) || post.category,
        language: clean(body.language, 30) || post.language,
        license: allowedLicenses.includes(body.license) ? body.license : post.license,
        complexity: clean(body.complexity, 100), updatedAt: new Date().toISOString()
      });
      await savePosts(posts);
      return json(publicPost(post));
    }

    if (method === 'DELETE' && !action) {
      if (!requireOwner(post, body.ownerToken)) return fail(403, '이 게시글을 작성한 브라우저에서만 삭제할 수 있어.');
      await savePosts(posts.filter(item => item.id !== postId));
      return json({ ok: true });
    }

    if (method === 'POST' && action === 'view') {
      // The author opening their own post does not count.
      if (requireOwner(post, body.ownerToken)) return json({ views: Number(post.views) || 0 });
      const id = clean(body.clientId, 100);
      if (id.length < 10) return fail(400, '조회 정보를 확인해 줘.');
      const day = new Date().toISOString().slice(0, 10);
      const seen = post.viewedBy && typeof post.viewedBy === 'object' ? post.viewedBy : {};
      if (seen[id] !== day) {
        seen[id] = day;
        post.viewedBy = seen;
        post.views = (Number(post.views) || 0) + 1;
        await savePosts(posts);
      }
      return json({ views: Number(post.views) || 0 });
    }

    if (method === 'POST' && action === 'like') {
      const id = clean(body.clientId, 100);
      if (id.length < 10) return fail(400, '좋아요 요청 정보를 확인해 줘.');
      post.likedBy = Array.isArray(post.likedBy) ? post.likedBy : [];
      const index = post.likedBy.indexOf(id);
      if (index >= 0) post.likedBy.splice(index, 1);
      else post.likedBy.push(id);
      post.likes = post.likedBy.length;
      await savePosts(posts);
      return json({ likes: post.likes, liked: index < 0 });
    }

    if (method === 'POST' && action === 'copy') {
      post.copies = (Number(post.copies) || 0) + 1;
      await savePosts(posts);
      return json({ copies: post.copies });
    }

    if (method === 'POST' && action === 'comments') {
      const author = clean(body.author, 24);
      const text = clean(body.text, 1000);
      if (author.length < 2) return fail(400, '닉네임은 2글자 이상 입력해 줘.');
      if (!text) return fail(400, '댓글 내용을 입력해 줘.');
      post.comments = Array.isArray(post.comments) ? post.comments : [];
      if (post.comments.length >= 500) return fail(429, '댓글이 너무 많아.');
      const parentId = body.parentId ? clean(body.parentId, 100) : null;
      if (parentId && !post.comments.some(c => c.id === parentId && !c.parentId)) return fail(400, '원래 댓글을 찾을 수 없어.');
      const comment = { id: randomUUID(), author, text, parentId, createdAt: new Date().toISOString() };
      post.comments.push(comment);
      await savePosts(posts);
      return json(comment, 201);
    }

    if (method === 'POST' && action === 'accept') {
      if (post.type !== 'question') return fail(404, '질문을 찾을 수 없어.');
      if (!requireOwner(post, body.ownerToken)) return fail(403, '질문을 작성한 브라우저에서만 답변을 채택할 수 있어.');
      if (!Array.isArray(post.comments) || !post.comments.some(comment => comment.id === body.answerId)) return fail(400, '답변을 찾을 수 없어.');
      post.acceptedAnswer = body.answerId;
      await savePosts(posts);
      return json({ ok: true, acceptedAnswer: body.answerId });
    }

    return fail(405, '지원하지 않는 요청이야.');
  } catch (error) {
    console.error('TALON function error:', error);
    return fail(500, '저장소에 연결하지 못했어. Netlify Functions 로그를 확인해 줘.');
  }
}
