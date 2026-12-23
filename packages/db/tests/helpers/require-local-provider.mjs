const provider = process.env.DB_TEST_PROVIDER?.trim().toLowerCase();
if (provider && provider !== 'local') {
  throw new Error('This command requires DB_TEST_PROVIDER=local or an unset provider.');
}
