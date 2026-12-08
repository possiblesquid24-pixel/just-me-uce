# Privacy — what is stored and where

- **Everything lives on the organizer's PC**, in the `data` folder: participant names, Telegram usernames, picks, timestamps, and the invitation codes (kept so you can copy links again). Nothing is sent to any server run by the app's author.
- **Participants** see only their own picks. They never see other people's names or results.
- **The organizer dashboard** only opens on the organizer's PC. Requests that arrive through the public link are refused.
- **Videos** stay on Mega. Phones download them directly from Mega using the key in your share link. The app gives the key only to people with a valid invitation.
- **Cloudflare** carries the traffic between participants and your PC (encrypted HTTPS). Mega and Cloudflare see participants' IP addresses, as any website would.
- **Deleting a person** (Participants → ⋯ → Delete) removes their name, Telegram and every vote. Backups made earlier still contain them until those backups rotate out (14 days) or you delete them from `data\backups`.
