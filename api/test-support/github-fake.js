/**
 * A fake GitHub for making repositories: the signed-in account is `login`, it belongs to `orgs`, and `taken` lists the
 * full names that exist. Keeps what was asked as { method, path, body, token }.
 */
export function fakeGithub({ login = 'octo', orgs = ['acme'], taken = [], deny = [] } = {}) {
  const asked = [];
  const reply = (body, status = 200) => ({ ok: status < 400, status, json: async () => body });
  const fetch = async (url, options = {}) => {
    const { pathname, searchParams } = new URL(url);
    const body = options.body ? JSON.parse(options.body) : null;
    const token = String(options.headers?.Authorization || '').replace('Bearer ', '');
    asked.push({ method: options.method || 'GET', path: pathname, body, token });
    if (pathname === '/user') return reply({ login, avatar_url: `https://avatars.example.com/${login}` });
    if (pathname === '/user/orgs') return reply(searchParams.get('page') === '1' ? orgs.map((org) => ({ login: org, avatar_url: `https://avatars.example.com/${org}` })) : []);
    if (options.method === 'POST' && /^\/(user|orgs\/[^/]+)\/repos$/.test(pathname)) {
      const owner = pathname === '/user/repos' ? login : pathname.split('/')[2];
      if (pathname !== '/user/repos' && !orgs.includes(owner)) return reply({ message: 'Not Found' }, 404);
      if (deny.includes(owner)) return reply({ message: 'You are not allowed to create repositories in this organization' }, 403);
      if (taken.includes(`${owner}/${body.name}`)) return reply({ message: 'Repository creation failed.', errors: [{ resource: 'Repository', code: 'custom', field: 'name', message: 'name already exists on this account' }] }, 422);
      return reply({ full_name: `${owner}/${body.name}`, name: body.name, owner: { login: owner }, html_url: `https://github.com/${owner}/${body.name}`, private: body.private, description: body.description || null }, 201);
    }
    return reply({ message: `unexpected ${pathname}` }, 500);
  };
  return { fetch, asked, created: () => asked.filter((call) => call.method === 'POST') };
}
