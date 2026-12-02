// Deterministic ~1 KB documents shaped like a site-management record.
// Shared by the benchmark page and the runner that seeds CouchDB.
const words = ('inspection scaffold permit concrete drainage handover snag ' +
  'electrical plumbing roofing glazing groundworks steel timber survey ' +
  'variation instruction certificate defect access hoarding').split(' ');

const pick = (i, k) => words[(i * 7 + k * 13) % words.length];

export function makeDoc(i) {
  const sentence = (k) => Array.from({ length: 12 }, (_, j) => pick(i + j, k)).join(' ');
  return {
    _id: `task_${String(i).padStart(6, '0')}`,
    type: 'task',
    title: `${pick(i, 1)} ${pick(i, 2)} #${i}`,
    description: [sentence(1), sentence(2), sentence(3), sentence(4), sentence(5)].join('. '),
    status: ['open', 'in_progress', 'done'][i % 3],
    priority: i % 5,
    siteId: `site_${i % 40}`,
    assignees: [`user_${i % 17}`, `user_${(i + 5) % 17}`],
    tags: [pick(i, 6), pick(i, 7), pick(i, 8)],
    dueDate: new Date(Date.UTC(2027, 0, 1 + (i % 365))).toISOString(),
    createdAt: new Date(Date.UTC(2026, 0, 1, 0, 0, i)).toISOString(),
    checklist: Array.from({ length: 4 }, (_, k) => ({ item: sentence(10 + k).slice(0, 40), done: (i + k) % 2 === 0 })),
  };
}
