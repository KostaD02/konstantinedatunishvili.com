const fs = require("fs");
const { createHash } = require("crypto");
const path = require("path");
const eleventySass = require("eleventy-sass");
const markdownIt = require("markdown-it");
const markdownAnchor = require("markdown-it-anchor");
const markdownItHighlight = require("markdown-it-highlightjs");
const { listPages } = require("./scripts/pagination");
const seriesList = require("./src/_data/seriesList.json");

// ? Collections built below, they are not blog tags and must stay out of the tag navigation
const GENERATED_COLLECTIONS = ["blogPages", "tagPages", "seriesPages"];

module.exports = function (eleventyConfig) {
  eleventyConfig.addPlugin(eleventySass, {
    sass: {
      loadPaths: ["node_modules"],
      charset: false,
    },
  });

  eleventyConfig.addPassthroughCopy("src/assets");
  eleventyConfig.addPassthroughCopy("src/scripts");
  // * One file per feature, a page only downloads the ones it imports
  const BRAND_SCRIPTS = ["reveal", "diagrams", "lightbox", "code-copy"].map(
    (feature) => `kostad-brand-${feature}.min.js`,
  );

  eleventyConfig.addPassthroughCopy(
    Object.fromEntries(
      BRAND_SCRIPTS.map((file) => [
        `node_modules/@kostad/brand/dist/${file}`,
        `vendor/kostad-brand/${file}`,
      ]),
    ),
  );

  // * Only the entry and its chunks, a page downloads just the chunks its diagram types need
  eleventyConfig.addPassthroughCopy({
    "node_modules/mermaid/dist/mermaid.esm.min.mjs":
      "vendor/mermaid/mermaid.esm.min.mjs",
    "node_modules/mermaid/dist/chunks/mermaid.esm.min/*.mjs":
      "vendor/mermaid/chunks/mermaid.esm.min",
  });

  // * The package is the built page, the whole folder is served as it is at /chillsaver/
  eleventyConfig.addPassthroughCopy({
    "node_modules/@kostad/chillsaver/dist": "chillsaver",
  });

  // ! Every file that changes an output must be listed here, a missing one leaves readers on a stale copy for a year
  const ASSET_SOURCES = {
    ...Object.fromEntries(
      BRAND_SCRIPTS.map((file) => [
        `/vendor/kostad-brand/${file}`,
        [`node_modules/@kostad/brand/dist/${file}`],
      ]),
    ),
    "/vendor/mermaid/mermaid.esm.min.mjs": [
      "node_modules/mermaid/dist/mermaid.esm.min.mjs",
    ],
    // ? The stylesheet is compiled while pages render, so its inputs and their versions stand in for it
    "/styles/style.css": [
      "src/styles/style.scss",
      "node_modules/@kostad/brand/package.json",
      "node_modules/sass/package.json",
    ],
  };

  // * The content hash goes in the URL, so a changed file gets a new address and can be cached for a year
  eleventyConfig.addFilter("hashed", function (url) {
    const sources = ASSET_SOURCES[url] ?? [path.join("src", url)];
    const hash = createHash("sha256");

    sources.forEach((source) => hash.update(fs.readFileSync(source)));

    return `${url}?v=${hash.digest("hex").slice(0, 8)}`;
  });

  eleventyConfig.addPassthroughCopy("src/robots.txt");
  eleventyConfig.addPassthroughCopy("src/sitemap.xml");
  eleventyConfig.addPassthroughCopy("src/_redirects");
  eleventyConfig.addPassthroughCopy("src/_headers");
  eleventyConfig.addPassthroughCopy({ "src/assets/icons/favicon.ico": "favicon.ico" });

  // * Listing pages are chunked here so the blog and every tag share one page size and one link set
  eleventyConfig.addCollection("blogPages", function (collectionApi) {
    return listPages("/blog", [...collectionApi.getFilteredByTag("post")].reverse());
  });

  eleventyConfig.addCollection("tagPages", function (collectionApi) {
    const posts = [...collectionApi.getFilteredByTag("post")].reverse();
    const tags = [...new Set(posts.flatMap((post) => post.data.tags))].filter(
      (tag) => tag !== "post",
    );

    return tags.flatMap((tag) =>
      listPages(
        `/tags/${tag.toLowerCase()}`,
        posts.filter((post) => post.data.tags.includes(tag)),
        { tag },
      ),
    );
  });

  // * Part numbers come from the date order of the posts, never from the posts themselves
  eleventyConfig.addCollection("seriesPages", function (collectionApi) {
    const posts = collectionApi.getFilteredByTag("post");
    const unknown = posts.find(
      (post) => post.data.series && !seriesList.some((series) => series.slug === post.data.series),
    );

    if (unknown) {
      throw new Error(`${unknown.inputPath}: series "${unknown.data.series}" is not in seriesList.json`);
    }

    return seriesList.map((series) => ({
      ...series,
      url: `/series/${series.slug}`,
      posts: posts.filter((post) => post.data.series === series.slug),
    }));
  });

  eleventyConfig.addFilter("seriesPart", function (seriesPages = [], url) {
    for (const series of seriesPages) {
      const index = series.posts.findIndex((post) => post.url === url);

      if (index !== -1) {
        return {
          series,
          number: index + 1,
          previous: series.posts[index - 1],
          next: series.posts[index + 1],
        };
      }
    }
  });

  eleventyConfig.addShortcode("year", () => `${new Date().getFullYear()}`);

  eleventyConfig.addFilter("aFilter", function (array = [], filterBy = "") {
    return array.filter((item) => item[filterBy]);
  });

  eleventyConfig.addFilter(
    "aSlice",
    function (array = [], start = 0, end = array.length) {
      return array.slice(start, end);
    },
  );

  eleventyConfig.addFilter("capitalCase", function (string) {
    return string.charAt(0).toUpperCase() + string.slice(1);
  });

  // ! Reads the PNG header only, other formats will return wrong numbers
  eleventyConfig.addFilter("imageSize", function (src) {
    const buffer = fs.readFileSync(path.join("src", src));
    return { width: buffer.readUInt32BE(16), height: buffer.readUInt32BE(20) };
  });

  eleventyConfig.addFilter("isoDate", function (date) {
    return new Date(date).toISOString();
  });

  eleventyConfig.addFilter("blogDate", function (data) {
    const date = new Date(data);
    return date.toLocaleDateString("en-US", {
      month: "short",
      day: "2-digit",
      year: "numeric",
    });
  });

  eleventyConfig.addFilter("tagNavigationList", function (data) {
    return Object.keys(data).filter(
      (tag) => tag !== "post" && GENERATED_COLLECTIONS.includes(tag) === false,
    );
  });

  eleventyConfig.addFilter("isBlogPage", function (page) {
    return page.includes("blog") || page.includes("tags");
  });

  eleventyConfig.addFilter("parseUrlLastSegment", function (url) {
    // ? /blog/page/2 and /tags/web/page/2 still belong to the blog and to the web tag
    return (
      url
        .replace(/\/page\/\d+(\.html)?$/, "")
        .split("/")
        .pop()
        .split(".")[0] || "all"
    );
  });

  const md = markdownIt({
    html: true,
    linkify: true,
    typographer: true,
  });

  // * Default slugify percent-encodes punctuation (`?` -> `%3F`), breaking hand-written anchors
  md.use(markdownAnchor, {
    slugify: (string) =>
      String(string)
        .trim()
        .toLowerCase()
        .replace(/[^\p{L}\p{N}\s-]/gu, "")
        .replace(/[\s-]+/g, "-")
        .replace(/^-+|-+$/g, ""),
    permalink: markdownAnchor.permalink.headerLink({
      class: "kd-header-anchor",
    }),
  });

  // * Every heading gets a keyboard-only link that skips its section, subsections included
  md.core.ruler.push("skip_links", (state) => {
    const tokens = state.tokens;
    const headings = [];

    tokens.forEach((token, index) => {
      if (token.type === "heading_open" && token.attrGet("id")) {
        headings.push({
          index,
          id: token.attrGet("id"),
          depth: Number(token.tag.slice(1)),
          title: tokens[index + 1].children
            .filter(
              (child) => child.type === "text" || child.type === "code_inline",
            )
            .map((child) => child.content)
            .join(""),
        });
      }
    });

    // ? Backwards, so an insertion never shifts the indexes still to be visited
    for (let i = headings.length - 2; i >= 0; i--) {
      const heading = headings[i];
      // ? The next heading that is not a subsection of this one
      const target = headings
        .slice(i + 1)
        .find((next) => next.depth <= heading.depth);

      if (!target) {
        continue;
      }

      const skip = new state.Token("html_block", "", 0);
      skip.content = `<p><a class="kd-skip kd-skip--inline" href="#${md.utils.escapeHtml(target.id)}">Skip to ${md.utils.escapeHtml(target.title)}</a></p>\n`;
      // ? heading_open, inline, heading_close: the link lands right after the heading
      tokens.splice(heading.index + 3, 0, skip);
    }
  });

  md.use(markdownItHighlight, { auto: false });

  // * Mermaid blocks are drawn in the browser, without JavaScript the source stays readable
  const renderFence = md.renderer.rules.fence;
  md.renderer.rules.fence = (tokens, index, options, env, self) => {
    const token = tokens[index];

    if (token.info.trim() !== "mermaid") {
      return renderFence(tokens, index, options, env, self);
    }

    return `<figure class="kd-diagram"><pre class="mermaid">${md.utils.escapeHtml(token.content)}</pre></figure>\n`;
  };

  md.renderer.rules.table_open = () =>
    '<div class="kd-table-scroll"><table class="kd-rows">';
  md.renderer.rules.table_close = () => "</table></div>";

  eleventyConfig.setLibrary("md", md);

  return {
    dir: {
      input: "src",
      output: "_site",
      layouts: "layouts/page",
      includes: "layouts/partials",
    },
  };
};
