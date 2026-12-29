import "./brandMark.css";

/**
 * A service's own logo on the chip that connects it, drawn only where its
 * owner's published rules allow a product to name its integration with it
 * (docs/integrations.md, "Logos on the connect chips"). Each is its owner's
 * file as published, in the colors that owner names, never the chip's own.
 */
const MARKS = {
  // GitHub_Invertocat_Black.svg and its White twin (brand.github.com).
  github: {
    viewBox: "0 -1.5 98 98",
    paths: [
      // i18n-exempt: a drawing's path
      "M41.4395 69.3848C28.8066 67.8535 19.9062 58.7617 19.9062 46.9902C19.9062 42.2051 21.6289 37.0371 24.5 33.5918C23.2559 30.4336 23.4473 23.7344 24.8828 20.959C28.7109 20.4805 33.8789 22.4902 36.9414 25.2656C40.5781 24.1172 44.4062 23.543 49.0957 23.543C53.7852 23.543 57.6133 24.1172 61.0586 25.1699C64.0254 22.4902 69.2891 20.4805 73.1172 20.959C74.457 23.543 74.6484 30.2422 73.4043 33.4961C76.4668 37.1328 78.0937 42.0137 78.0937 46.9902C78.0937 58.7617 69.1934 67.6621 56.3691 69.2891C59.623 71.3945 61.8242 75.9883 61.8242 81.252L61.8242 91.2051C61.8242 94.0762 64.2168 95.7031 67.0879 94.5547C84.4102 87.9512 98 70.6289 98 49.1914C98 22.1074 75.9883 6.69539e-07 48.9043 4.309e-07C21.8203 1.92261e-07 -1.9479e-07 22.1074 -4.3343e-07 49.1914C-6.20631e-07 70.4375 13.4941 88.0469 31.6777 94.6504C34.2617 95.6074 36.75 93.8848 36.75 91.3008L36.75 83.6445C35.4102 84.2188 33.6875 84.6016 32.1562 84.6016C25.8398 84.6016 22.1074 81.1563 19.4277 74.7441C18.375 72.1602 17.2266 70.6289 15.0254 70.3418C13.877 70.2461 13.4941 69.7676 13.4941 69.1934C13.4941 68.0449 15.4082 67.1836 17.3223 67.1836C20.0977 67.1836 22.4902 68.9063 24.9785 72.4473C26.8926 75.2227 28.9023 76.4668 31.2949 76.4668C33.6875 76.4668 35.2187 75.6055 37.4199 73.4043C39.0469 71.7773 40.291 70.3418 41.4395 69.3848Z",
    ],
  },
  // BitbucketIcon and AtlassianIcon, neutral appearance (@atlaskit/logo 23.4.1).
  bitbucket: {
    viewBox: "0 0 24 24",
    paths: [
      "M0 6a6 6 0 0 1 6-6h12a6 6 0 0 1 6 6v12a6 6 0 0 1-6 6H6a6 6 0 0 1-6-6z",
      "m17.898 11.353-.994 6.064c-.065.367-.324.583-.691.583H7.787c-.367 0-.627-.216-.691-.583L5.346 6.604C5.28 6.237 5.476 6 5.82 6h12.358c.346 0 .54.237.475.604l-.475 2.85c-.065.41-.303.582-.691.582h-7.432c-.109 0-.173.065-.152.194l.584 3.583c.021.086.086.151.172.151h2.68c.086 0 .15-.065.172-.151l.41-2.59c.044-.324.26-.453.563-.453H17.4c.432 0 .562.216.497.582",
    ],
  },
  atlassian: {
    viewBox: "2 2 28 28",
    paths: [
      "M27.545 24.378 16.96 3.208c-.208-.458-.417-.541-.667-.541-.208 0-.458.083-.708.5-1.5 2.375-2.167 5.125-2.167 8 0 4.001 2.042 7.752 5.042 13.795.334.666.584.791 1.167.791h7.335c.541 0 .833-.208.833-.625 0-.208-.042-.333-.25-.75M12.168 14.377c-.834-1.25-1.084-1.334-1.292-1.334s-.333.083-.708.834L4.875 24.46c-.167.334-.208.459-.208.625 0 .334.291.667.916.667h7.46c.5 0 .875-.416 1.083-1.208.25-1 .334-1.876.334-2.917 0-2.917-1.292-5.751-2.292-7.251",
    ],
  },
} as const;

/** The services whose logo a chip may carry, by the name the chip shows. */
const MARK_OF: Readonly<Record<string, keyof typeof MARKS>> = {
  GitHub: "github",
  "GitHub Enterprise": "github",
  Bitbucket: "bitbucket",
  Atlassian: "atlassian",
};

/** What leads a chip: the service's logo where it may be shown, otherwise the plus every other chip has. */
export function ChipLead({ name, plus }: { name: string; plus: React.ReactNode }) {
  const id = Object.hasOwn(MARK_OF, name) ? MARK_OF[name] : undefined;
  if (!id) return plus;
  const { viewBox, paths } = MARKS[id];
  return (
    <svg data-brand-mark={id} width="14" height="14" viewBox={viewBox} aria-hidden="true">
      {paths.map((d) => (
        <path key={d} d={d} />
      ))}
    </svg>
  );
}
