# Publishing the repository (GitHub + Zenodo DOI)

1. **Before the first push**
   * Check the DOI placeholders in `CITATION.cff` and `README.md` (filled in after the Zenodo release).
   * Make sure no `.env`, data file or dump is in the folder: `git status --ignored`.
2. **Create the GitHub repository** (empty, without README) e.g. `sql-partial-credit-assessment`, then:
   ```bash
   git init -b main
   git add .
   git commit -m "Code accompanying the paper"
   git remote add origin https://github.com/fabijanicmario/sql-partial-credit-assessment.git
   git push -u origin main
   ```
3. **Connect Zenodo**: log in to zenodo.org with GitHub → *GitHub* in the account menu →
   switch the repository on.
4. **Make a release** on GitHub (e.g. `v1.0.0`). Zenodo archives it automatically and assigns
   a DOI (one for the version and a concept DOI for all versions).
5. **Add the DOI** to `README.md` (badge), `CITATION.cff` (`doi:`) and to the paper (Data
   availability statement), then make release `v1.0.1` if you change the files.
6. For the review stage, if the journal requires anonymity, use an anonymised copy
   (e.g. anonymous.4open.science) instead of the GitHub link.
