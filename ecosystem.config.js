// PM2 config — only needed if you deploy on a Hostinger VPS instead of the
// managed "Node.js Web App" hosting.  Usage:  pm2 start ecosystem.config.js
module.exports = {
  apps: [
    {
      name: 'it-helpdesk',
      script: 'server.js',
      instances: 1, // keep 1: the SQLite file must have a single writer
      exec_mode: 'fork',
      env: {
        NODE_ENV: 'production',
        PORT: 3000,
      },
    },
  ],
};
