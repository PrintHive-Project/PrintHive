# PrintHive - Agents & Coding Assistants Configuration

This repository houses the full-stack codebase for PrintHive (Next.js, Three.js, Express, PostgreSQL, MinIO).

## Essential Guidelines for AI Assistants:
1. **Typography Rule**: NEVER use typographic dashes (En-Dash U+2013 or Em-Dash U+2014). Strictly use standard ASCII minus `-`.
2. **Architecture**: Always reference `packages/shared-types` before creating or modifying API models.
3. **Storage**: Never commit large STL, OBJ, or G-Code binaries to Git. Store runtime assets in local MinIO buckets.
4. **Documentation**: Detailed architecture, roles, and security specs are located in `.ai/`.
