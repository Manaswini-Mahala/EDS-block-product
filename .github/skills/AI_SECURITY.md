# AI Security Guidelines

## 1. Purpose

Define security rules for AI-assisted development to prevent accidental exposure of credentials, sensitive information, and confidential project data.

These rules apply to all existing and future AI skills and agents.

## 2. Sensitive Data Protection

AI must never intentionally access, request, expose, or hardcode:

- API keys, passwords, and access tokens.
- Private keys and certificates.
- Database credentials.
- Production environment variables.
- Session tokens and confidential customer data.

Files such as `.env`, credential files, certificates, and secret directories must be excluded from AI context wherever supported.

## 3. Credential Management

- Use placeholders such as `API_KEY_PLACEHOLDER` in generated code.
- Store actual credentials in approved environment variables or secure secret storage.
- Never include real credentials in prompts, source code, logs, or documentation.
- Never expose secrets through browser-side JavaScript or client-side configuration.
- Use server-side integrations for operations requiring confidential credentials.

## 4. File Access and Permissions

- Access only files required for the requested task.
- Follow configured AI file exclusions and repository permissions.
- Do not modify sensitive configuration without approval.
- Require developer approval for destructive operations, authentication changes, and sensitive external actions.
- Never bypass configured access restrictions.

## 5. Security Validation

Before completing a task:

- Check modified files for accidentally exposed credentials.
- Run available secret-scanning checks.
- Verify that sensitive files are not committed.
- Review API integrations for secure credential handling.
- Report any unresolved security concerns.

If a credential is exposed, do not reproduce it. Notify the developer and recommend rotating the credential.

## 6. Skill Integration

All AI skills must reference and follow this document before performing development activities.

**Core Principle:** AI can assist with secure implementation, but developers remain responsible for credential management, permissions, and approving sensitive operations.