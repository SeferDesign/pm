// The release this build belongs to (YYYY.MM.NNN). The release workflow passes it to the image build as APP_VERSION;
// anywhere else (local development, tests) it is "dev".
export const appVersion = process.env.APP_VERSION || 'dev';
