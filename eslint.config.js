import firebaseRulesPlugin from '@firebase/eslint-plugin-security-rules';

export default [
  {
    ignores: ['dist/**/*', 'dev-dist/**/*', 'node_modules/**/*', 'src/**/*', 'public/**/*', 'tmp/**/*'],
  },
  firebaseRulesPlugin.configs['flat/recommended'],
];
