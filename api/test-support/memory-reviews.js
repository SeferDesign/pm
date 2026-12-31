// The MemoryStore's AI reviews (db/store/reviews.js).
export const reviewsMemory = {
  async createReview({ taskId, prUrl, headSha, provider = null, model = null, auto = false }) {
    this.reviews ||= [];
    const review = { id: this.reviews.length + 1, task_id: taskId, pr_url: prUrl, head_sha: headSha, status: 'running', launch_id: null, provider, model, auto, thread_id: null, link: null, findings: [], meets_task: null, error: null, sent: [], sent_at: null, dismissed_at: null, finished_at: null, created_at: new Date().toISOString() };
    this.reviews.push(review);
    return this.getReview(review.id);
  },
  async getReview(id) {
    const review = (this.reviews || []).find((item) => item.id === Number(id));
    if (!review) return null;
    const launch = this.launches.find((item) => item.id === review.launch_id);
    return { ...review, launch_status: launch?.status ?? null, launch_message: launch?.message ?? null };
  },
  async listReviews(taskId) {
    const mine = (this.reviews || []).filter((review) => review.task_id === taskId).reverse();
    return Promise.all(mine.map((review) => this.getReview(review.id)));
  },
  async updateReview(id, input) {
    Object.assign((this.reviews || []).find((item) => item.id === Number(id)), Object.fromEntries(Object.entries(input).filter(([, value]) => value !== undefined)));
    return this.getReview(id);
  },
  async listRecentReviews(days) {
    const recent = (this.reviews || []).filter((review) => Date.parse(review.created_at) > Date.now() - days * 86_400_000).reverse();
    return Promise.all(recent.map((review) => this.getReview(review.id)));
  },
  async listPrFixes(taskId) {
    return (this.prFixes || []).filter((fix) => fix.task_id === taskId).reverse();
  },
  async addPrFix({ taskId, prUrl, headSha, kind }) {
    this.prFixes ||= [];
    if (this.prFixes.some((fix) => fix.task_id === taskId && fix.pr_url === prUrl && fix.head_sha === headSha && fix.kind === kind)) return false;
    this.prFixes.push({ id: this.prFixes.length + 1, task_id: taskId, pr_url: prUrl, head_sha: headSha, kind, created_at: new Date().toISOString() });
    return true;
  },
  async listOpenReviews() {
    const latest = new Map((this.reviews || []).map((review) => [review.task_id, review]));
    const open = [...latest.values()].filter((review) => ['passed', 'changes'].includes(review.status) && !review.sent_at && !review.dismissed_at
      && this.tasks.find((task) => task.id === review.task_id)?.state !== 'done').reverse();
    return Promise.all(open.map((review) => this.getReview(review.id)));
  }
};
