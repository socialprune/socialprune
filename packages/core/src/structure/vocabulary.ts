// Only report names from known export layouts. An arbitrary dictionary key
// can be a username even when it happens to spell a field from another file.
// Field sources: the synthetic X and Instagram variants and the public format
// references in spikes/s4-real-exports/schema.ts. No dependency on the spike.
export interface Schema {
  keys?: ReadonlyMap<string, Schema>;
  element?: Schema;
}

function record(names: string[], nested: Record<string, Schema> = {}): Schema {
  const keys = new Map(Object.entries(nested));
  for (const name of names) keys.set(name, {});
  return { keys };
}
function array(element: Schema): Schema {
  return { element };
}

const user = record(['id', 'id_str', 'screen_name', 'name', 'indices']);
const links = array(record(['url', 'expanded_url', 'display_url', 'indices']));
const size = record(['w', 'h', 'resize']);
const media = array(
  record(
    [
      'id',
      'id_str',
      'type',
      'url',
      'display_url',
      'expanded_url',
      'media_url',
      'media_url_https',
      'indices',
    ],
    {
      sizes: record([], {
        small: size,
        medium: size,
        large: size,
        thumb: size,
      }),
      video_info: record(['aspect_ratio', 'duration_millis'], {
        variants: array(record(['url', 'content_type', 'bitrate'])),
      }),
    },
  ),
);
const tweet = record(
  [
    'id',
    'id_str',
    'created_at',
    'full_text',
    'text',
    'favorite_count',
    'retweet_count',
    'in_reply_to_status_id_str',
    'in_reply_to_user_id_str',
    'in_reply_to_screen_name',
    'quoted_status_id_str',
    'source',
    'truncated',
    'favorited',
    'retweeted',
    'display_text_range',
    'lang',
    'possibly_sensitive',
  ],
  {
    user,
    entities: record([], {
      urls: links,
      user_mentions: array(user),
      media,
      hashtags: array(record(['text', 'indices'])),
      symbols: array(record(['text', 'indices'])),
    }),
    extended_entities: record([], { media }),
    edit_info: record([], {
      initial: record([
        'editTweetIds',
        'editableUntil',
        'editsRemaining',
        'isEditEligible',
      ]),
    }),
  },
);
// Older exports have flat rows, newer exports wrap them in `tweet`.
const tweets = array({ keys: new Map(tweet.keys).set('tweet', tweet) });
const notes = array(
  record([], {
    noteTweet: record(['noteTweetId', 'createdAt'], {
      core: record(['text'], { urls: links, mentions: array(user) }),
    }),
  }),
);
const account = array(
  record([], {
    account: record([
      'accountId',
      'username',
      'email',
      'phoneNumber',
      'createdAt',
      'createdVia',
      'accountDisplayName',
    ]),
  }),
);
const part = record(['mediaDirectory'], {
  files: array(record(['fileName', 'globalName', 'count', 'partNumber'])),
});
const manifest = record([], {
  userInfo: record(['accountId', 'userName', 'displayName']),
  archiveInfo: record([
    'generationDate',
    'sizeBytes',
    'isArchivePartial',
    'maxPartSizeBytes',
  ]),
  dataTypes: record([], {
    tweets: part,
    account: part,
    deletedTweets: part,
    noteTweet: part,
    communityTweet: part,
  }),
});

const slot = record(['value', 'timestamp', 'href']);
const comment = record(['title', 'media_owner'], {
  string_map_data: record([], {
    Comment: slot,
    Time: slot,
    'Media Owner': slot,
    Kommentar: slot,
    Zeit: slot,
    Medieninhaber: slot,
  }),
  string_list_data: array(slot),
  media_list_data: array(
    record(['uri', 'creation_timestamp', 'media_metadata']),
  ),
  media_map_data: {},
});
const comments = array(comment);
const profile = record([], {
  profile_user: array(
    record([], {
      string_map_data: record([], {
        Username: slot,
        Benutzername: slot,
        Email: slot,
        'Phone Number': slot,
        Name: slot,
        Bio: slot,
      }),
    }),
  ),
});

// Keys here are normalized basenames, never examples of arbitrary filenames.
export const files: ReadonlyMap<string, Schema> = new Map([
  ['tweets.js', tweets],
  ['tweets-partN.js', tweets],
  ['tweet.js', tweets],
  ['tweet-partN.js', tweets],
  ['deleted-tweets.js', tweets],
  ['deleted-tweets-partN.js', tweets],
  ['community-tweet.js', tweets],
  ['community-tweet-partN.js', tweets],
  ['N_N.js', tweets],
  ['note-tweet.js', notes],
  ['note-tweet-partN.js', notes],
  ['account.js', account],
  ['manifest.js', manifest],
  [
    'user_details.js',
    record(['id', 'screen_name', 'full_name', 'bio', 'location']),
  ],
  ['post_comments.json', comments],
  ['post_comments_N.json', comments],
  [
    'reels_comments.json',
    { ...comments, ...record([], { comments_reels_comments: comments }) },
  ],
  [
    'comments.json',
    record(['media_comments', 'story_comments', 'live_comments']),
  ],
  ['personal_information.json', profile],
  [
    'posts.json',
    array(record(['text', 'title', 'caption', 'creation_timestamp'])),
  ],
  ['posts_N.json', array(record(['title', 'creation_timestamp']))],
  ['liked_posts.json', {}],
]);

export const extensions = new Set([
  '',
  'html',
  'htm',
  'txt',
  'csv',
  'jpg',
  'jpeg',
  'png',
  'gif',
  'webp',
  'mp4',
  'mov',
  'zip',
  'css',
]);

export function assignment(target: string): string {
  if (target === 'window.__THAR_CONFIG') return target;
  if (/^Grailbird\.data\.tweets_\d{4}_\d{2}$/.test(target))
    return 'Grailbird.data.tweets_N_N';
  if (
    /^window\.YTD\.(?:tweets?|account|note_tweet|community_tweet|deleted_tweets)\.part\d+$/.test(
      target,
    )
  )
    return target.replace(/\d+$/, 'N');
  return '<key>';
}
