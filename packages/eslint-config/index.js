// `typescript-eslint` recommended already reports `let` without reassignment and `any`.
export const codeStyle = {
  rules: {
    // `const { secret: _secret, ...rest } = value` omits a field from a copy.
    '@typescript-eslint/no-unused-vars': ['error', { ignoreRestSiblings: true }],
    'no-else-return': ['error', { allowElseIf: false }],
  },
}
