// * Shared by the Eleventy config and the sitemap script so the page size cannot drift apart
const PAGE_SIZE = 5;

// * One entry per listing page: its own slice of items plus the links to every page of the set
function listPages(base, items, extra = {}) {
  const totalPages = Math.max(Math.ceil(items.length / PAGE_SIZE), 1);
  const hrefs = Array.from({ length: totalPages }, (_, index) =>
    index === 0 ? base : `${base}/page/${index + 1}`,
  );

  return hrefs.map((href, index) => ({
    ...extra,
    posts: items.slice(index * PAGE_SIZE, (index + 1) * PAGE_SIZE),
    pageNumber: index,
    totalPages,
    hrefs,
    file: `${href}.html`,
  }));
}

module.exports = { PAGE_SIZE, listPages };
