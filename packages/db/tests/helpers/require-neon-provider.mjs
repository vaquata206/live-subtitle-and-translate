if (process.env.DB_TEST_PROVIDER?.trim().toLowerCase() !== 'neon') {
  throw new Error('test:integration:neon requires DB_TEST_PROVIDER=neon.');
}
