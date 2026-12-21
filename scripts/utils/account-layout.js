/** @param {Element} main */
export default function prepareAccountLayout(main) {
  /** @typedef {{section: Element, inner: Element | null, background: boolean,
   * metadata: Element | null, navigation: Element | null}} LayoutPlan */
  const plans = Array.from(main.querySelectorAll(':scope > .section'))
    .flatMap(/** @returns {LayoutPlan[]} */ (section) => {
      const inner = section.querySelector(':scope > .account-layout-inner');
      if (inner) {
        if (inner.querySelectorAll(':scope > .account-navigation-wrapper').length !== 1
        || inner.querySelectorAll(':scope > .account-content').length !== 1
        || inner.children.length !== 2
        || !inner.firstElementChild?.classList.contains('account-navigation-wrapper')
        || section.querySelectorAll('.account-layout-inner').length !== 1
        || section.querySelectorAll('.account-navigation-wrapper').length !== 1
        || section.querySelector('.section-metadata')) {
          throw new TypeError('Malformed prepared account layout.');
        }
        return [{
          section,
          inner,
          background: section.classList.contains('account-background'),
          metadata: null,
          navigation: null,
        }];
      }
      const metadata = section.querySelectorAll('.section-metadata');
      const navigation = section.querySelectorAll(':scope > .account-navigation-wrapper');
      const authored = section.classList.contains('account-layout');
      if (!authored && (!navigation.length || !metadata.length)) return [];
      if (metadata.length > 1 || navigation.length !== 1
      || section.querySelectorAll('.account-navigation-wrapper').length !== 1) {
        throw new TypeError('Account layout requires one navigation and at most one metadata block.');
      }
      let background = section.classList.contains('account-background');
      /** @type {HTMLElement | null} */
      let wrapper = null;
      if (metadata.length) {
        const rows = Array.from(metadata[0].children);
        const cells = Array.from(rows[0]?.children ?? []);
        if (rows.length !== 1 || cells.length !== 2
        || cells[0].textContent?.trim().toLowerCase() !== 'style') {
          throw new TypeError('Invalid account section metadata.');
        }
        const styles = cells[1].textContent?.split(',').map((value) => value.trim()) ?? [];
        if (!styles.includes('account-layout') || new Set(styles).size !== styles.length
        || styles.some((value) => !['account-layout', 'account-background'].includes(value))) {
          throw new TypeError('Unsupported account section style.');
        }
        wrapper = metadata[0].parentElement;
        if (!wrapper || wrapper.parentElement !== section || wrapper.children.length !== 1) {
          throw new TypeError('Account metadata requires its own direct section wrapper.');
        }
        background = background || styles.includes('account-background');
      }
      const content = Array.from(section.children).filter((child) => child !== wrapper);
      if (content[0] !== navigation[0] || content.length < 2) {
        throw new TypeError('Account navigation must precede account content.');
      }
      return [{
        section,
        inner: null,
        background,
        metadata: wrapper,
        navigation: navigation[0],
      }];
    });
  plans.forEach(({
    section, inner, metadata, navigation, background,
  }) => {
    if (inner) {
      const content = inner.querySelector(':scope > .account-content');
      Array.from(section.children).filter((child) => child !== inner)
        .forEach((child) => content?.append(child));
      return;
    }
    metadata?.remove();
    const container = section.ownerDocument.createElement('div');
    container.className = 'account-layout-inner';
    const content = section.ownerDocument.createElement('div');
    content.className = 'account-content';
    Array.from(section.children).filter((child) => child !== navigation)
      .forEach((child) => content.append(child));
    if (navigation) container.append(navigation);
    container.append(content);
    section.append(container);
    section.classList.add('account-layout');
    section.classList.toggle('account-background', background);
  });
}
