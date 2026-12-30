const fs = require("fs");
const path = require("path");
const { execFileSync } = require("child_process");
const { listPages } = require("./pagination");
const seriesList = require("../src/_data/seriesList.json");

const BASE_URL = "https://konstantinedatunishvili.com";
const REPO_DIR = path.join(__dirname, "..");
const SRC_DIR = path.join(REPO_DIR, "src");
const GIT_OPTIONS = {
  cwd: REPO_DIR,
  encoding: "utf-8",
  stdio: ["ignore", "pipe", "ignore"],
};

const routesMap = new Map();

// ! A shallow clone dates every file to HEAD, so it is deepened first and lastmod is dropped if that fails
const hasFullHistory = (() => {
  const isShallow = () =>
    execFileSync(
      "git",
      ["rev-parse", "--is-shallow-repository"],
      GIT_OPTIONS,
    ).trim() !== "false";

  try {
    if (isShallow()) {
      execFileSync("git", ["fetch", "--unshallow", "--quiet"], {
        ...GIT_OPTIONS,
        timeout: 60000,
      });
    }

    return !isShallow();
  } catch {
    return false;
  }
})();

// * Newest git commit date of the given source files, "" when it cannot be derived
function lastCommitDate(files) {
  let newest = "";

  if (!hasFullHistory) {
    return newest;
  }

  for (const file of files) {
    try {
      const date = execFileSync(
        "git",
        ["log", "-1", "--format=%cs", "--", file],
        GIT_OPTIONS,
      ).trim();

      if (date > newest) {
        newest = date;
      }
    } catch {
      // ? No git history available, the field is omitted rather than faked
    }
  }

  return newest;
}

// * Release date of the installed version, from the newest entry of the changelog the package ships, "" when there is none
function packageReleaseDate(name) {
  try {
    const changelog = fs.readFileSync(
      path.join(REPO_DIR, "node_modules", name, "CHANGELOG.md"),
      "utf-8",
    );

    return changelog.match(/^## .*\((\d{4}-\d{2}-\d{2})\)/m)?.[1] ?? "";
  } catch {
    return "";
  }
}

// * Predefined static routes

routesMap.set("/", {
  priority: 1.0,
  lastMod: lastCommitDate([
    path.join(SRC_DIR, "index.njk"),
    path.join(SRC_DIR, "_data", "consts.json"),
    path.join(SRC_DIR, "_data", "experiences.json"),
    path.join(SRC_DIR, "_data", "projects.json"),
    path.join(SRC_DIR, "_data", "skills.json"),
    path.join(SRC_DIR, "_data", "urls.json"),
    path.join(SRC_DIR, "_data", "works.json"),
  ]),
});

routesMap.set("/assets/files/resume.pdf", {
  priority: 0.7,
  lastMod: lastCommitDate([
    path.join(SRC_DIR, "assets", "files", "resume.pdf"),
  ]),
});

routesMap.set("/blog", {
  priority: 0.9,
});

routesMap.set("/archive", {
  priority: 0.8,
  lastMod: lastCommitDate([
    path.join(SRC_DIR, "archive.njk"),
    path.join(SRC_DIR, "_data", "projects.json"),
  ]),
});

routesMap.set("/qr-project", {
  priority: 0.7,
  lastMod: "2024-08-04",
});

routesMap.set("/chillsaver/", {
  priority: 0.7,
  lastMod: packageReleaseDate("@kostad/chillsaver"),
});

function fillArticlesRoutes() {
  const articlesDir = path.join(SRC_DIR, "blog");
  const articleFiles = fs.readdirSync(articlesDir);
  let newestArticle = "";
  const articles = [];
  const newestInSeries = {};

  for (const file of articleFiles) {
    if (path.extname(file) === ".md") {
      articles.push(file);
      const filePath = path.join(articlesDir, file);
      const fileContent = fs.readFileSync(filePath, "utf-8");
      const match = fileContent.match(/^date:\s*(\d{4}-\d{2}-\d{2})/m);
      const lastMod = match ? match[1] : "";
      const route = `/blog/${path.basename(file, ".md")}/`;

      routesMap.set(route, {
        lastMod,
        priority: 0.8,
      });
      if (lastMod > newestArticle) {
        newestArticle = lastMod;
      }

      const series = fileContent.match(/^series:\s*["']?([\w-]+)/m)?.[1];

      if (series && lastMod > (newestInSeries[series] ?? "")) {
        newestInSeries[series] = lastMod;
      }
    }
  }

  return { newestArticle, articles, newestInSeries };
}

async function main() {
  const { newestArticle, articles, newestInSeries } = fillArticlesRoutes();
  routesMap.get("/blog").lastMod = newestArticle;

  routesMap.set("/series", {
    lastMod: Object.values(newestInSeries).sort().pop() ?? "",
    priority: 0.7,
  });

  for (const series of seriesList) {
    routesMap.set(`/series/${series.slug}`, {
      lastMod: newestInSeries[series.slug] ?? "",
      priority: 0.9,
    });
  }

  // * Page one is /blog itself, the rest are the paginated listing pages
  for (const page of listPages("/blog", articles).slice(1)) {
    routesMap.set(page.hrefs[page.pageNumber], {
      lastMod: newestArticle,
      priority: 0.5,
    });
  }

  let content = "";

  const routes = [...routesMap].sort(
    ([routeA, a], [routeB, b]) =>
      b.priority - a.priority || routeA.localeCompare(routeB),
  );

  for (const [route, info] of routes) {
    const lastMod = info.lastMod ? `<lastmod>${info.lastMod}</lastmod>` : "";
    content += `<url><loc>${BASE_URL}${route}</loc>${lastMod}<priority>${info.priority}</priority></url>`;
  }
  const sitemap = `<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${content}</urlset>`;
  fs.writeFileSync(path.join(SRC_DIR, "sitemap.xml"), sitemap);
}

main();
