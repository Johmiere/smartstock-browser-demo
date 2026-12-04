# Collaborating on the published SmartStock AI

Use [this GitHub repository](https://github.com/Johmiere/smartstock-browser-demo) as the shared project. The published site is [SmartStock AI on Render](https://smartstock-browser-demo.onrender.com/).

1. Clone the repository and pull main before starting. Create a branch for your change. Alternatively, use a fork if you do not have write access.
2. Edit the repository files under app/ and scripts/. Test in the local trial from the README.
3. Push your branch and open a pull request to main. Review and merge after testing. If two people change the same lines, resolve the conflict before merging.
4. The person with Render access opens the existing service and selects Manual Deploy > Deploy latest commit. Wait for the live event and check the same public URL. Render builds directly from the checked-in files. A new copy of smartstock-demo.zip is not needed.
5. Use the live demo with sample data. A free Render restart or deploy can reset manually entered demo data. Each local trial uses a separate database. Keep passwords, API keys, and deployment settings private.

The public repo is open for reading and forking. Direct pushes require an invitation from the repository owner and acceptance by the teammate. A pull request from a fork is enough to share a change without granting direct write access.
