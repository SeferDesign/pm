// Pasted pictures: part of the flat MySqlStore API (see ../store.js).
export const imagesMethods = {
  async createImage({ token, content_type, data }) {
    await this.pool.query('INSERT INTO images (token, content_type, bytes, data, created_at) VALUES (?, ?, ?, ?, UTC_TIMESTAMP())', [token, content_type, data.length, data]);
    return { token, content_type, bytes: data.length };
  },

  /** The picture's type and bytes, or null. */
  async getImage(token) {
    const [row] = await this.query('SELECT content_type, data FROM images WHERE token = ?', [String(token)]);
    return row ? { content_type: row.content_type, data: row.data } : null;
  }
};
