export default {
  plugins: [{
    name: 'controlled-local-config',
    transformIndexHtml(html) { return html.replace('</head>', '<meta name="local-config-loaded" content="yes"></head>'); },
  }],
};
