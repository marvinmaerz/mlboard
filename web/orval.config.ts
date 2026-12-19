import { defineConfig } from 'orval'

// Generates typed fetch functions + TanStack Query hooks from the server's OpenAPI spec.
// Regenerate with `npm run gen:api` (exports openapi.json from the server first).
export default defineConfig({
  mlboard: {
    input: './openapi.json',
    output: {
      mode: 'split',
      target: './src/api/generated/mlboard.ts',
      schemas: './src/api/generated/model',
      client: 'react-query',
      httpClient: 'fetch',
      clean: true,
      override: {
        mutator: {
          path: './src/api/fetcher.ts',
          name: 'apiFetch',
        },
        fetch: {
          // Hooks/functions resolve to the response body, not { data, status, headers }.
          includeHttpResponseReturnType: false,
        },
      },
    },
  },
})
