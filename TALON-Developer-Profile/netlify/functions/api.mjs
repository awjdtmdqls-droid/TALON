import { getStore } from '@netlify/blobs';
import { createHash, randomUUID } from 'node:crypto';

const store = getStore('talon-community');
const profilesStore = getStore('talon-profiles');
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
  const { ownerHash, likedBy = [], ...visible } = post;
  return { ...visible, likes: likedBy.length, liked: typeof clientId === 'string' && likedBy.includes(clientId) };
}
function requireOwner(post, token) {
  return Boolean(post?.ownerHash && typeof token === 'string' && token.length >= 32 && hashToken(token) === post.ownerHash);
}
function validProfileId(id) {
  return typeof id === 'string' && /^[a-zA-Z0-9_-]{10,100}$/.test(id);
}
function profilePostSummary(post) {
  return {
    id: post.id, title: post.title, type: post.type, category: post.category,
    createdAt: post.createdAt, likes: Number(post.likes) || 0, copies: Number(post.copies) || 0
  };
}
function buildProfileResponse(profile, nickname, relatedPosts) {
  const safePosts = relatedPosts.sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt)).map(profilePostSummary);
  return {
    nickname: profile?.nickname || nickname || '개발자',
    bio: profile?.bio || '',
    stats: {
      posts: safePosts.length,
      likes: safePosts.reduce((sum, post) => sum + post.likes, 0),
      copies: safePosts.reduce((sum, post) => sum + post.copies, 0)
    },
    posts: safePosts
  };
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

    const profileMatch = pathname.match(/^\/api\/profiles\/([^/]+)$/);
    if (method === 'GET' && profileMatch) {
      const profileId = decodeURIComponent(profileMatch[1]);
      if (!validProfileId(profileId)) return fail(400, '프로필 주소가 올바르지 않아.');
      const requestedName = clean(routeUrl.searchParams.get('name'), 24);
      const profile = await profilesStore.get(`profile:${profileId}`, { type: 'json', consistency: 'strong' });
      const allPosts = await readPosts();
      const nickname = profile?.nickname || requestedName || '개발자';
      // authorId가 없는 이전 게시글은 닉네임으로 통계를 연결해 이전 데이터도 표시합니다.
      const relatedPosts = allPosts.filter(post => post.authorId === profileId || (!post.authorId && clean(post.author, 24) === nickname));
      return json(buildProfileResponse(profile, nickname, relatedPosts));
    }

    if (method === 'GET' && pathname === '/api/legacy-profile') {
      const nickname = clean(routeUrl.searchParams.get('name'), 24);
      if (nickname.length < 2) return fail(400, '프로필 닉네임을 확인해 줘.');
      const allPosts = await readPosts();
      const relatedPosts = allPosts.filter(post => !post.authorId && clean(post.author, 24) === nickname);
      return json(buildProfileResponse(null, nickname, relatedPosts));
    }

    const body = method === 'GET' || method === 'HEAD' ? {} : await request.json().catch(() => ({}));

    if (method === 'PATCH' && profileMatch) {
      const profileId = decodeURIComponent(profileMatch[1]);
      if (!validProfileId(profileId)) return fail(400, '프로필 주소가 올바르지 않아.');
      const nickname = clean(body.nickname, 24);
      const bio = clean(body.bio, 150);
      const ownerToken = typeof body.ownerToken === 'string' ? body.ownerToken : '';
      if (nickname.length < 2) return fail(400, '닉네임은 2글자 이상 입력해 줘.');
      if (ownerToken.length < 32) return fail(400, '프로필 저장 정보를 확인할 수 없어. 페이지를 새로고침해 줘.');
      const existing = await profilesStore.get(`profile:${profileId}`, { type: 'json', consistency: 'strong' });
      if (existing?.ownerHash && !requireOwner(existing, ownerToken)) return fail(403, '이 프로필을 만든 브라우저에서만 수정할 수 있어.');
      const profile = {
        id: profileId, nickname, bio,
        ownerHash: existing?.ownerHash || hashToken(ownerToken),
        createdAt: existing?.createdAt || new Date().toISOString(),
        updatedAt: new Date().toISOString()
      };
      await profilesStore.setJSON(`profile:${profileId}`, profile);
      return json({ nickname: profile.nickname, bio: profile.bio, updatedAt: profile.updatedAt });
    }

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
      let authorId = validProfileId(body.authorId) ? body.authorId : '';
      const profileOwnerToken = typeof body.profileOwnerToken === 'string' ? body.profileOwnerToken : '';

      if (author.length < 2) return fail(400, '닉네임은 2글자 이상 입력해 줘.');
      if (!title) return fail(400, '제목을 입력해 줘.');
      if (type === 'question' && !description) return fail(400, '질문 내용을 입력해 줘.');
      if (type !== 'question' && !code.trim()) return fail(400, '공유할 코드를 입력해 줘.');
      if (ownerToken.length < 32) return fail(400, '게시글 소유 토큰을 만들지 못했어. 페이지를 새로고침해 줘.');

      const posts = await readPosts();
      if (posts.length >= 1000) return fail(429, '게시글이 너무 많아.');
      if (authorId && profileOwnerToken.length >= 32) {
        const profileKey = `profile:${authorId}`;
        const existingProfile = await profilesStore.get(profileKey, { type: 'json', consistency: 'strong' });
        if (!existingProfile) {
          await profilesStore.setJSON(profileKey, {
            id: authorId, nickname: author, bio: '', ownerHash: hashToken(profileOwnerToken),
            createdAt: new Date().toISOString(), updatedAt: new Date().toISOString()
          });
        } else if (requireOwner(existingProfile, profileOwnerToken)) {
          await profilesStore.setJSON(profileKey, { ...existingProfile, nickname: author, updatedAt: new Date().toISOString() });
        } else {
          // 토큰을 잃어버린 브라우저가 기존 프로필의 소유권을 덮어쓰지 않도록 연결을 끊습니다.
          authorId = '';
        }
      } else {
        authorId = '';
      }
      const created = {
        id: randomUUID(), author, authorId, title, description, code, type,
        category: clean(body.category, 30) || language,
        language, license, complexity: clean(body.complexity, 100),
        ownerHash: hashToken(ownerToken), likes: 0, likedBy: [], copies: 0,
        comments: [], acceptedAnswer: null, createdAt: new Date().toISOString()
      };
      posts.push(created);
      await savePosts(posts);
      return json(publicPost(created), 201);
    }

    const match = pathname.match(/^\/api\/posts\/([^/]+)(?:\/(like|copy|comments|accept))?$/);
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
      const comment = { id: randomUUID(), author, text, createdAt: new Date().toISOString() };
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
