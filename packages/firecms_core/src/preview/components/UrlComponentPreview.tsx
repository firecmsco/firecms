import React, { useMemo } from "react";

import { ImagePreview } from "./ImagePreview.js";
import { getThumbnailMeasure, sanitizeUrl } from "../util.js";
import { PreviewType } from "../../types/index.js";
import { PreviewSize } from "../PropertyPreviewProps.js";
import { cls, DescriptionIcon, OpenInNewIcon, Tooltip, Typography } from "@firecms/ui";
import { EmptyValue } from "./EmptyValue.js";
import { useTranslation } from "../../hooks/useTranslation.js";

/**
 * @group Preview components
 */
export function UrlComponentPreview({
    url,
    previewType,
    size,
    hint,
    interactive = true,
    fill
}: {
    url: string,
    previewType?: PreviewType,
    size: PreviewSize,
    hint?: string,
    // for video controls
    interactive?: boolean,
    fill?: boolean
}): React.ReactElement {

    const { t } = useTranslation();

    if (!previewType) {
        if (!url || !url.trim()) return <EmptyValue />;
        return (
            <a className="flex gap-4 break-words items-center font-medium text-primary visited:text-primary dark:visited:text-primary dark:text-primary"
                href={sanitizeUrl(url)}
                rel="noopener noreferrer"
                onMouseDown={(e: React.MouseEvent) => {
                    e.preventDefault();
                }}
                target="_blank">
                <OpenInNewIcon size={"small"} />
                {url}
            </a>
        );
    }

    if (previewType === "image") {
        return <ImagePreview url={url}
            size={size}
            fill={fill} />;
    } else if (previewType === "audio") {
        return <audio controls
            className={"max-w-100%"}
            src={url}>
            {t("browser_does_not_support_audio")}
        </audio>;
    } else if (previewType === "video") {
        return <VideoPreview size={size} src={url} interactive={interactive} />;
    } else {
        return (
            <Tooltip title={hint}>
                <a
                    href={sanitizeUrl(url)}
                    rel="noopener noreferrer"
                    target="_blank"
                    onClick={(e) => e.stopPropagation()}
                    className="flex flex-col items-center justify-center"
                    style={{
                        width: getThumbnailMeasure(size),
                        height: getThumbnailMeasure(size)
                    }}>
                    <DescriptionIcon className="text-surface-700 dark:text-surface-300" />
                    {hint && <Typography
                        className="max-w-full truncate rtl text-left"
                        variant={"caption"}>{hint}</Typography>}
                </a>
            </Tooltip>
        );
    }
}

function VideoPreview({
    size,
    src,
    interactive
}: { size: PreviewSize, src: string, interactive: boolean }) {

    const imageSize = useMemo(() => {
        if (size === "small")
            return "140px";
        else if (size === "medium")
            return "240px";
        else if (size === "large")
            return "100%";
        else throw new Error("Invalid size");
    }, [size]);

    const videoProps = {
        controls: interactive
    };
    return <video
        style={{
            position: "relative",
            objectFit: "cover",
            width: imageSize,
            minWidth: "140px",
            // height: imageSize,
            maxHeight: "100%"
        }}
        {...videoProps}
        className={cls("max-w-100% rounded", { "pointer-events-none": !interactive })}>
        <source src={src} />
    </video>;
}
