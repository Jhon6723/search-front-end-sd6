import { connection } from 'next/server';
import Search from './search';

export default async function Page() {
  await connection();
  return <Search
    keycloakUrl={process.env.SEARCH_UI_KEYCLOAK_URL || 'http://localhost:8081'}
    allowManualToken={process.env.SEARCH_UI_ALLOW_MANUAL_TOKEN === 'true'}
  />;
}
