import { readFile, writeFile } from 'node:fs/promises';

// Only saved responses: this fetch implementation cannot reach the network.
export function savedApi(path) {
  return async url => {
    const plan = JSON.parse(await readFile(path, 'utf8'));
    const answers = JSON.parse(await readFile(new URL('./sonar/publish.json', import.meta.url), 'utf8'));
    const endpoint = url.pathname;
    const params = url.searchParams;
    plan.api.push({ endpoint, params: Object.fromEntries(params) });
    await writeFile(path, JSON.stringify(plan));
    if (plan.fail === 'api') throw new Error('synthetic-sonar-secret');
    if (plan.fail === 'json') return new Response('synthetic-sonar-secret');
    if (endpoint === '/api/ce/task') {
      return Response.json({ task: { ...answers.task, status: plan.fail === 'task' ? 'FAILED' : 'SUCCESS', analysisId: `analysis-${plan.scans.length}` } });
    }
    if (endpoint === '/api/ce/component') {
      return Response.json({ current: { id: plan.fail === 'stale' ? 'old-task' : `task-${plan.scans.length}`, analysisId: `analysis-${plan.scans.length}` }, queue: [] });
    }
    if (endpoint === '/api/qualitygates/project_status') {
      if (params.get('analysisId') !== `analysis-${plan.scans.length}`) throw Error('gate is not pinned to the submitted analysis');
      return Response.json({ projectStatus: { status: plan.fail === 'pending' ? 'NONE' : (plan.verdicts[plan.scans.length - 1] ?? plan.verdicts.at(-1)) } });
    }
    if (endpoint === '/api/issues/search') {
      if (params.get('issues')) {
        const key = params.get('issues');
        return Response.json({ issues: [{ key, tags: plan.tags[key] ?? ['existing'], comments: plan.comments[key] ?? [] }] });
      }
      return Response.json((plan.testIssue === true || plan.testIssue?.[plan.scans.length - 1]) ? answers.issues : { issues: [], total: 0 });
    }
    // POST parameters are in the second argument, handled below.
    throw Error(`Unexpected API endpoint ${endpoint}`);
  };
}
export function publishFetch(path) {
  const get = savedApi(path);
  return async (url, options) => {
    if (options?.method !== 'POST') return get(url);
    const plan = JSON.parse(await readFile(path, 'utf8'));
    const form = new URLSearchParams(options.body);
    const key = form.get('issue');
    if (url.pathname.endsWith('/set_tags')) plan.tags[key] = form.get('tags').split(',');
    else if (url.pathname.endsWith('/add_comment')) (plan.comments[key] ??= []).push({ markdown: form.get('text') });
    else throw Error('Unexpected POST');
    await writeFile(path, JSON.stringify(plan));
    return Response.json({});
  };
}
