import decorateProfile from '../blocks/user-profile/user-profile.js';
import decorateNavigation from '../blocks/account-navigation/account-navigation.js';
import { createProfileSchema } from '../scripts/config/profile-forms.js';
import type { FormSchema, FieldRuntime } from '../scripts/models/forms';
declare const block: HTMLElement;
const schema: FormSchema = createProfileSchema();
const readonly: FieldRuntime = { readOnly: true };
void [decorateProfile, decorateNavigation, block, schema, readonly];
