import html2canvas from "html2canvas";

const KIOSK_WIDTH = 1366;
const KIOSK_HEIGHT = 768;

// NUEVO: menuHash es la firma de los datos actuales del menu; se envia al backend para
// guardarla en Cloudinary y poder detectar despues si la imagen publicada esta desactualizada.
export async function generateAndUploadKioskMenu(menuId: string, menuHash: string) {
    const kioskId = `kiosk-${menuId}`;
    console.log("Generating kiosk image for:", kioskId);

    const element = document.getElementById(kioskId);
    if (!element) {
        throw new Error(`Kiosk element not found: ${kioskId}`);
    }

    // Find the parent .kiosk-container
    const container = element.closest(".kiosk-container") as HTMLElement | null;

    // Hide all sibling menus except the target
    const hiddenSiblings: HTMLElement[] = [];
    if (container) {
        const allMenus = container.querySelectorAll(".menu") as NodeListOf<HTMLElement>;
        allMenus.forEach((menu) => {
            if (menu.id !== kioskId) {
                menu.style.display = "none";
                hiddenSiblings.push(menu);
            }
        });
    }

    try {
        const canvas = await html2canvas(element, {
            scale: 2,
            useCORS: true,
            width: KIOSK_WIDTH,
            height: KIOSK_HEIGHT,
            windowWidth: KIOSK_WIDTH,
            windowHeight: KIOSK_HEIGHT,
        });

        return new Promise<void>((resolve, reject) => {
            canvas.toBlob(async (blob) => {
                if (!blob) return reject(new Error("Blob not created"));

                const reader = new FileReader();
                reader.readAsDataURL(blob);

                reader.onloadend = async () => {
                    console.log("Uploading kiosk image for:", kioskId);

                    try {
                        const res = await fetch("/.netlify/functions/upload-menu", {
                            method: "POST",
                            body: JSON.stringify({
                                image: reader.result,
                                id: kioskId,
                                // NUEVO: guarda la firma de los datos junto a la imagen kiosk subida.
                                hash: menuHash,
                            }),
                        });

                        if (!res.ok) {
                            const text = await res.text().catch(() => "Unknown error");
                            throw new Error(`Kiosk upload failed (${res.status}): ${text}`);
                        }

                        console.log("Kiosk upload finished for:", kioskId);
                        resolve();
                    } catch (err) {
                        reject(err instanceof Error ? err : new Error(String(err)));
                    }
                };
            }, "image/webp", 0.85);
        });
    } finally {
        // Restore hidden siblings
        hiddenSiblings.forEach((m) => {
            m.style.display = "";
        });
    }
}
