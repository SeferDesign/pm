// No color written as a value in the web's CSS: a color is a role (var(--primary)).
export default {
  extends: ['@seferdesign/brand/stylelint'],
  ignoreFiles: ['**/node_modules/**', 'web/.next/**', 'web/.next-e2e/**']
};
