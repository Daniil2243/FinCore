module.exports = {
  testEnvironment: 'node',
  testRegex: /[\\/]test[\\/].*\.spec\.ts$/.source,
  transform: { '^.+\\.ts$': ['ts-jest', { tsconfig: 'tsconfig.json' }] },
  testTimeout: 25000,
};
